import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { PlaybackStore } from '@/lib/playback'
import { GROUND_Y } from '@/lib/scene'
import { GRASS } from '@/lib/scenery'
import type { Layout } from '@/lib/scenery'
import { lightAt, momentAt, overcast, sunAt, sunDirection } from '@/lib/sunlight'
import type { Light, Rgb } from '@/lib/sunlight'
import type { RaceWeather } from '@/lib/weather'
import type { WetTrack } from '@/lib/wetTrack'
import type { RaceData } from '@/types'

/** The light of the Simple style, the same for every race. */
const PLAIN = { ambient: 0.85, sky: 0.55, lamp: 1.1, point: 0.5, fog: [320, 900] as const }
const PLAIN_COLORS = {
  sky: new THREE.Color('#d4d4d8'),
  ground: new THREE.Color('#18181b'),
  lamp: new THREE.Color('#ffffff'),
  fog: new THREE.Color('#09090b'),
}
const PLAIN_LAMP = new THREE.Vector3(60, 120, 40)

/** In the Scenic style the haze starts and ends at these distances. */
const HAZE = [260, 900] as const
/** How much of the land's colour the haze takes at most: less than all of it, so that the horizon stays a line. */
const HAZE_MOST = 0.6
const LAND = new THREE.Color(GRASS)
/** Half the size of the area with shadows, and how high it is, in scene units. It holds any circuit. */
const SHADOW_REACH = 76
const SHADOW_HEIGHT = 14
const SUN_DISTANCE = 400
/** Degrees the sun moves before the shadows are drawn again; less when it is low and they are long. */
const SHADOW_STEP = 0.2
/** Pixels of the shadow picture, for a computer and for a phone. */
const SHADOW_PIXELS = window.matchMedia('(pointer: coarse)').matches ? 2048 : 4096

/** The floodlighting shines from straight above the circuit, so it needs no lamps. */
const FLOOD_HEIGHT = 170
const FLOOD_REACH = 85
const FLOOD_STRENGTH = 8
const FLOOD_PIXELS = 512

/** The floodlighting on the ground: bright along the track and the pit lane, and faint further away. */
function floodTexture({ points, lane }: Layout) {
  const canvas = document.createElement('canvas')
  canvas.width = FLOOD_PIXELS
  canvas.height = FLOOD_PIXELS
  const context = canvas.getContext('2d')
  if (context) {
    context.fillStyle = '#000000'
    context.fillRect(0, 0, FLOOD_PIXELS, FLOOD_PIXELS)
    const scale = FLOOD_PIXELS / (FLOOD_REACH * 2)
    context.scale(scale, scale)
    context.translate(FLOOD_REACH, FLOOD_REACH)
    context.lineJoin = 'round'
    context.lineCap = 'round'
    // Many thin layers, ever narrower, make a soft edge.
    context.strokeStyle = 'rgb(255 246 232 / 0.11)'
    for (let width = 26; width >= 3; width -= 1) {
      context.lineWidth = width
      context.beginPath()
      points.forEach(({ x, z }) => context.lineTo(x, z))
      context.closePath()
      context.stroke()
      if (!lane) continue
      context.beginPath()
      lane.drawn.forEach(({ x, z }) => context.lineTo(x, z))
      context.stroke()
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

const paint = (color: THREE.Color, [red, green, blue]: Rgb) =>
  color.setRGB(red, green, blue, THREE.SRGBColorSpace)

function skyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      zenith: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      glowColor: { value: new THREE.Color() },
      glow: { value: 0 },
      ground: { value: new THREE.Color() },
      sunColor: { value: new THREE.Color() },
      sun: { value: new THREE.Vector3(0, 1, 0) },
      clear: { value: 1 },
      haze: { value: new THREE.Vector2(...HAZE) },
      groundY: { value: GROUND_Y },
    },
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPosition.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 zenith;
      uniform vec3 horizon;
      uniform vec3 glowColor;
      uniform float glow;
      uniform vec3 ground;
      uniform vec3 sunColor;
      uniform vec3 sun;
      uniform float clear;
      uniform vec2 haze;
      uniform float groundY;
      varying vec3 vWorldPosition;

      void main() {
        vec3 direction = normalize(vWorldPosition - cameraPosition);
        float height = direction.y;
        // Changes fastest just above the horizon, the only part of the sky that most views show.
        vec3 color = mix(horizon, zenith, 1.0 - exp(-max(0.0, height) * 5.0));
        // Wide and low at the horizon under the sun, and tight around the sun itself.
        float toward = max(0.0, dot(direction, sun));
        vec2 level = normalize(direction.xz + 1e-5);
        float side = max(0.0, dot(level, normalize(sun.xz + 1e-5)));
        float low = pow(side, 3.0) * exp(-abs(height) * 7.0) * (1.0 - smoothstep(0.15, 0.6, sun.y));
        float around = pow(toward, 60.0) * 0.6 * smoothstep(-0.05, 0.05, sun.y);
        color = mix(color, glowColor, clamp((low + around) * glow, 0.0, 1.0));
        // The sun, drawn larger than it is. It sets behind the horizon.
        float disc = smoothstep(0.99975, 0.99987, dot(direction, sun));
        color = mix(color, mix(sunColor, vec3(1.0), 0.35), disc * clear);
        // The land beyond the circuit, with the light and the haze of the land that is modelled there.
        float away = (cameraPosition.y - groundY) / max(1e-4, -height);
        float thick = max(0.0, away - haze.x) / (haze.y - haze.x) / ${HAZE_MOST.toFixed(2)};
        vec3 air = mix(horizon, glowColor, low * glow);
        vec3 land = mix(
          sRGBTransferOETF(vec4(toneMapping(ground), 1.0)).rgb,
          sRGBTransferOETF(vec4(air, 1.0)).rgb,
          ${HAZE_MOST.toFixed(2)} * (1.0 - exp(-thick))
        );
        float edge = max(fwidth(height), 0.0012);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(land, gl_FragColor.rgb, smoothstep(-edge, edge, height));
        // A little noise, or the dark sky would show bands.
        gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
      }
    `,
  })
}

type SunlightProps = {
  race: RaceData
  store: PlaybackStore
  weather: RaceWeather
  /** Where the circuit is, or null without scenery. */
  location: [latitude: number, longitude: number] | null
  layout: Layout | null
  /** False in the Simple style, which has the same plain light for every race. */
  scenic: boolean
  /** Gets the light of each frame, for what shines by itself at night. */
  lightRef: RefObject<Light | null>
  /** Gets how wet the roads are, and the sky they mirror. */
  wetTrack: WetTrack
}

/**
 * Every light in the scene, and the sky of the Scenic style. Both styles use the same lights, with
 * other strengths: with fewer or more of them, the graphics chip has to prepare every material again.
 */
export function Sunlight({
  race,
  store,
  weather,
  location,
  layout,
  scenic,
  lightRef,
  wetTrack,
}: SunlightProps) {
  const ambient = useRef<THREE.AmbientLight>(null)
  const heaven = useRef<THREE.HemisphereLight>(null)
  const sun = useRef<THREE.DirectionalLight>(null)
  const point = useRef<THREE.PointLight>(null)
  const flood = useRef<THREE.SpotLight>(null)
  const dome = useRef<THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>>(null)
  const material = useMemo(() => skyMaterial(), [])
  const lit = useMemo(() => layout && floodTexture(layout), [layout])
  /** The playback time and the sun for which the light and the shadows were last set. */
  const last = useRef<{ time: number; shadow: THREE.Vector3 | null } | null>(null)

  useEffect(() => () => material.dispose(), [material])
  useEffect(() => () => lit?.dispose(), [lit])
  // Another circuit or style needs its light at once, even when the playback time is the same. A plain
  // effect could run a frame late, and show the old light for a moment.
  useLayoutEffect(() => {
    last.current = null
  }, [race, location, layout, scenic])

  // Before the other frame callbacks, which read the light, and before the frame is drawn.
  useFrame(({ scene, camera }) => {
    dome.current?.position.copy(camera.position)
    const time = store.time
    if (last.current?.time === time) return
    if (!ambient.current || !heaven.current || !sun.current || !point.current) return
    if (!flood.current || !dome.current) return
    const fog = scene.fog as THREE.Fog | null
    const shadow = sun.current.shadow

    if (!scenic || !location) {
      ambient.current.intensity = PLAIN.ambient
      heaven.current.intensity = PLAIN.sky
      heaven.current.color.copy(PLAIN_COLORS.sky)
      heaven.current.groundColor.copy(PLAIN_COLORS.ground)
      sun.current.intensity = PLAIN.lamp
      sun.current.color.copy(PLAIN_COLORS.lamp)
      sun.current.position.copy(PLAIN_LAMP)
      point.current.intensity = PLAIN.point
      flood.current.intensity = 0
      shadow.intensity = 0
      if (fog) {
        fog.color.copy(PLAIN_COLORS.fog)
        ;[fog.near, fog.far] = PLAIN.fog
      }
      lightRef.current = null
      wetTrack.set(0, [0, 0, 0])
      last.current = { time, shadow: null }
      return
    }

    const place = sunAt(momentAt(race.time, time), location)
    const light = overcast(lightAt(place.height), weather.cloud(time))
    const { x, y, z } = sunDirection(place)
    const direction = new THREE.Vector3(x, y, z)
    ambient.current.intensity = 0
    point.current.intensity = 0
    heaven.current.intensity = light.sky
    paint(heaven.current.color, light.skyColor)
    paint(heaven.current.groundColor, light.groundColor)
    sun.current.intensity = light.sun
    paint(sun.current.color, light.sunColor)
    sun.current.position.copy(direction).multiplyScalar(SUN_DISTANCE)
    flood.current.intensity = light.floodlighting * FLOOD_STRENGTH
    shadow.intensity = light.shadow
    if (fog) {
      paint(fog.color, light.horizon)
      ;[fog.near, fog.far] = HAZE
    }
    const sky = dome.current.material.uniforms
    paint(sky.zenith.value, light.zenith)
    paint(sky.horizon.value, light.horizon)
    paint(sky.glowColor.value, light.glowColor)
    // What the modelled land gets where it is flat, from the sun and the whole sky.
    sky.ground.value
      .copy(sun.current.color)
      .multiplyScalar(light.sun * Math.max(0, y))
      .add(heaven.current.color.clone().multiplyScalar(light.sky))
      .multiply(LAND)
      .multiplyScalar(1 / Math.PI)
    paint(sky.sunColor.value, light.sunColor)
    sky.glow.value = light.glow
    sky.sun.value.copy(direction)
    sky.clear.value = light.disc
    wetTrack.set(weather.wet(time), light.horizon)
    lightRef.current = light

    // Nothing in the scenery moves, so the shadows only change with the sun.
    const before = last.current?.shadow ?? null
    const step = THREE.MathUtils.degToRad(SHADOW_STEP) * Math.max(0.05, y)
    const moved = !before || before.angleTo(direction) > step
    if (light.shadow > 0 && moved) {
      // From a low sun the circuit looks flat, so a lower picture has finer shadows.
      const reach = SHADOW_REACH * y + SHADOW_HEIGHT * Math.sqrt(1 - y * y)
      shadow.camera.top = reach
      shadow.camera.bottom = -reach
      shadow.camera.updateProjectionMatrix()
      shadow.needsUpdate = true
      last.current = { time, shadow: direction }
    } else {
      last.current = { time, shadow: before }
    }
  }, -2)

  return (
    <>
      <fog attach="fog" args={[PLAIN_COLORS.fog, ...PLAIN.fog]} />
      <ambientLight ref={ambient} intensity={PLAIN.ambient} />
      <hemisphereLight ref={heaven} args={[PLAIN_COLORS.sky, PLAIN_COLORS.ground, PLAIN.sky]} />
      <directionalLight
        ref={sun}
        castShadow
        position={PLAIN_LAMP}
        intensity={PLAIN.lamp}
        shadow-autoUpdate={false}
        shadow-intensity={0}
        shadow-mapSize={[SHADOW_PIXELS, SHADOW_PIXELS]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.06}
        shadow-radius={2}
      >
        <orthographicCamera
          attach="shadow-camera"
          args={[-SHADOW_REACH, SHADOW_REACH, SHADOW_REACH, -SHADOW_REACH, 1, SUN_DISTANCE * 2]}
        />
      </directionalLight>
      <pointLight ref={point} position={[0, 70, 0]} intensity={PLAIN.point} color="#e4e4e7" />
      <spotLight
        ref={flood}
        position={[0, FLOOD_HEIGHT, 0]}
        angle={Math.atan(FLOOD_REACH / FLOOD_HEIGHT)}
        penumbra={0.2}
        decay={0}
        intensity={0}
        map={lit}
      />
      <mesh ref={dome} material={material} renderOrder={-2} frustumCulled={false} visible={scenic}>
        <sphereGeometry args={[600, 32, 16]} />
      </mesh>
    </>
  )
}
