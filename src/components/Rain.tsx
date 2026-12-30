import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { PlaybackStore } from '@/lib/playback'
import type { Light } from '@/lib/sunlight'
import { readingAt } from '@/lib/weather'
import type { RaceWeather } from '@/lib/weather'
import type { RaceData } from '@/types'

/** The drops in the hardest rain, for a computer and for a phone. */
const DROPS = window.matchMedia('(pointer: coarse)').matches ? 1200 : 2600
/** The side of the cube around the camera that has the drops, in scene units. */
const SPACE = 24
/** How fast a drop falls, in scene units and in metres per second of real time. */
const FALL = 26
const REAL_FALL = 8
/** How long a drop is drawn, in seconds of its fall. */
const STREAK = 0.022

function dropGeometry() {
  const places = new Float32Array(DROPS * 6)
  const ends = new Float32Array(DROPS * 2)
  for (let drop = 0; drop < DROPS; drop += 1) {
    const place = [Math.random(), Math.random(), Math.random()]
    places.set([...place, ...place], drop * 6)
    ends[drop * 2 + 1] = 1
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(places, 3))
  geometry.setAttribute('end', new THREE.BufferAttribute(ends, 1))
  return geometry
}

function dropMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      /** How far the drops have moved past the camera, as a part of the cube. */
      moved: { value: new THREE.Vector3() },
      streak: { value: new THREE.Vector3() },
      color: { value: new THREE.Color() },
    },
    vertexShader: `
      attribute float end;
      uniform vec3 moved;
      uniform vec3 streak;
      varying float vStrength;
      void main() {
        // A drop that leaves the cube on one side comes back on the other.
        vec3 place = fract(position + moved) - 0.5;
        // Faint at the sides of the cube, or drops would appear out of nothing.
        vec3 side = smoothstep(0.5, 0.35, abs(place));
        vStrength = side.x * side.y * side.z * (1.0 - 0.8 * end);
        vec3 world = cameraPosition + place * ${SPACE.toFixed(1)} - streak * end;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 color;
      varying float vStrength;
      void main() {
        gl_FragColor = vec4(color, vStrength * 0.5);
        #include <colorspace_fragment>
      }
    `,
  })
}

type RainProps = {
  race: RaceData
  store: PlaybackStore
  weather: RaceWeather
  scenic: boolean
  /** The light of the current frame. */
  lightRef: RefObject<Light | null>
}

/**
 * The falling rain of the Scenic style. It falls in real time at every playback speed, slanted by the
 * wind, and stands still while the replay is paused. A viewer who asks for less motion gets none.
 */
export function Rain({ race, store, weather, scenic, lightRef }: RainProps) {
  const lines = useRef<THREE.LineSegments>(null)
  const geometry = useMemo(() => dropGeometry(), [])
  const material = useMemo(() => dropMaterial(), [])
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)'), [])
  /** How far the drops have fallen. */
  const fallen = useRef(new THREE.Vector3())

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame(({ camera }, delta) => {
    if (!lines.current) return
    const light = lightRef.current
    const rain = scenic && light && !still.matches ? weather.rain(store.time) : 0
    lines.current.visible = rain > 0
    if (!light || rain === 0) return
    geometry.setDrawRange(0, Math.ceil(DROPS * rain) * 2)

    // North is -z and east is +x, and the feed says where the wind comes from.
    const reading = readingAt(race.weather, store.time)
    const from = THREE.MathUtils.degToRad(reading?.windFrom ?? 0)
    const slant = (FALL * (reading?.wind ?? 0)) / REAL_FALL
    const fall = new THREE.Vector3(-Math.sin(from) * slant, -FALL, Math.cos(from) * slant)
    if (store.playing) fallen.current.addScaledVector(fall, Math.min(0.1, delta))
    // Kept small, because the graphics chip has few digits.
    for (const axis of ['x', 'y', 'z'] as const) fallen.current[axis] %= SPACE

    const { moved, streak, color } = material.uniforms
    moved.value.copy(fallen.current).sub(camera.position).divideScalar(SPACE)
    streak.value.copy(fall).multiplyScalar(STREAK)
    color.value.setRGB(...light.horizon, THREE.SRGBColorSpace).lerp(WHITE, 0.35)
  })

  return <lineSegments ref={lines} geometry={geometry} material={material} frustumCulled={false} visible={false} />
}

const WHITE = new THREE.Color('#ffffff')
