import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, RefObject } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import { Hand } from 'lucide-react'
import * as THREE from 'three'
import { CarTelemetry } from '@/components/CarTelemetry'
import { Compass, CompassNeedle } from '@/components/Compass'
import { DataWarning } from '@/components/DataWarning'
import { LocalTime } from '@/components/LocalTime'
import { MapCamera } from '@/components/MapCamera'
import type { MapCameraHandle } from '@/components/MapCamera'
import { Rain } from '@/components/Rain'
import { Scenery } from '@/components/Scenery'
import { Sunlight } from '@/components/Sunlight'
import { WeatherNumbers } from '@/components/WeatherNumbers'
import type { CameraMode } from '@/lib/camera'
import {
  formatLapTime,
  formatPenalty,
  formatSeconds,
  isPitting,
  sampleDriver,
  STATUSES,
  STEWARD_LABELS,
} from '@/lib/data'
import type { PlaybackStore } from '@/lib/playback'
import type { Heading, SceneTransform } from '@/lib/scene'
import {
  BRIDGE_REACH,
  CAMERA_FOV,
  chaseHeading,
  ELEVATION,
  findCrossover,
  GROUND_Y,
  makeTransform,
  overviewPosition,
  trackReach,
} from '@/lib/scene'
import { layScenery, pitShift } from '@/lib/scenery'
import type { PitLane } from '@/lib/scenery'
import type { Light } from '@/lib/sunlight'
import { raceWeather } from '@/lib/weather'
import { makeWetTrack, wettable } from '@/lib/wetTrack'
import type { WetTrack } from '@/lib/wetTrack'
import type { DriverData, HighlightEvent, RaceData, SceneryData, TrackStyle } from '@/types'

type RaceViewportProps = {
  race: RaceData
  store: PlaybackStore
  selectedDriver: string | null
  cameraMode: CameraMode
  /** Moves the camera of the free and top-down views. */
  mapCamera: RefObject<MapCameraHandle | null>
  highlight: HighlightEvent | null
  status: number
  /** False while another view covers the track: keeps the scene, but stops drawing it. */
  visible: boolean
  /** What stands around the track, or null when the circuit has none. */
  scenery: SceneryData | null
  trackStyle: TrackStyle
  onClickDriver: (code: string) => void
  /** Called with the race's id once its track is on the screen. */
  onDrawn: (raceId: string) => void
}

export function RaceViewport({
  race,
  store,
  selectedDriver,
  cameraMode,
  mapCamera,
  highlight,
  status,
  visible,
  scenery,
  trackStyle,
  onClickDriver,
  onDrawn,
}: RaceViewportProps) {
  const transform = useMemo(() => makeTransform(race.track), [race.track])
  const samples = useMemo(() => sampleTrack(race.track, transform), [race.track, transform])
  const layout = useMemo(
    () =>
      scenery &&
      layScenery(
        scenery,
        samples.map(({ point }) => point),
        transform,
      ),
    [scenery, samples, transform],
  )
  // The Simple style hides the scenery but keeps it: building it again makes the view stutter.
  const scenic = trackStyle === 'scenic' && layout !== null
  const lane = (scenic && layout.lane) || null
  const light = useRef<Light | null>(null)
  const dial = useRef<SVGSVGElement>(null)
  const weather = useMemo(() => raceWeather(race), [race])
  const wetTrack = useMemo(() => makeWetTrack(), [])
  // By day the scene is bright, so the text on it needs a darker background.
  const panel = scenic ? 'bg-zinc-950/85' : 'bg-zinc-950/70'
  // In a low track view the telemetry of the follow view leaves room for the name and the time only.
  const [hideWhenLow, tightWhenLow, smallWhenLow] =
    cameraMode === 'follow'
      ? [
          '[@container(max-height:289px)]:hidden',
          '[@container(max-height:289px)]:py-1',
          '[@container(max-height:289px)]:size-8',
        ]
      : ['', '', '']
  const statusMeta = STATUSES[status] ?? STATUSES[1]
  const [splash, setSplash] = useState(true)
  const [turn, setTurn] = useState<string | null>(null)
  const centre = useMemo(() => samples.map(({ point }) => point), [samples])

  return (
    <div
      hidden={!visible}
      role="region"
      aria-label="3D race track. Space plays or pauses. Arrow up and down change the selected driver. Arrow left and right change the selected event. T goes to the next turn, Shift T to the previous one. Plus and minus zoom. N turns the view north. Home shows the whole circuit. Enter toggles the follow view."
      aria-keyshortcuts="Space ArrowUp ArrowDown ArrowLeft ArrowRight T Shift+T Plus - N Home Enter"
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.focus({ preventScroll: true })
        setSplash(false)
      }}
      onWheel={() => setSplash(false)}
      onDragStart={(event) => event.preventDefault()}
      className="[container-type:size] relative h-full min-h-0 w-full select-none overflow-hidden bg-[#09090b] outline-none focus-visible:ring-2 focus-visible:ring-zinc-500 focus-visible:ring-inset"
    >
      <Canvas
        aria-hidden="true"
        frameloop={visible ? 'always' : 'never'}
        camera={{ position: overviewPosition(), fov: CAMERA_FOV, near: 0.1, far: 700 }}
        dpr={[1, 2]}
        shadows="percentage"
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        // The camera handles every touch, so the browser must not scroll or zoom the page.
        style={{ touchAction: 'none' }}
      >
        <color attach="background" args={['#09090b']} />
        <PlainSky visible={!scenic} />
        <Sunlight
          race={race}
          store={store}
          weather={weather}
          location={scenery?.location ?? null}
          layout={layout}
          scenic={scenic}
          lightRef={light}
          wetTrack={wetTrack}
        />
        <Rain race={race} store={store} weather={weather} scenic={scenic} lightRef={light} />

        <Track
          samples={samples}
          transform={transform}
          curtain={!scenic}
          outline={scenic && cameraMode !== 'follow'}
          wetTrack={wetTrack}
        />
        {layout && (
          <Scenery
            layout={layout}
            visible={scenic}
            follow={cameraMode === 'follow'}
            lightRef={light}
            wetTrack={wetTrack}
          />
        )}
        <StartFinish track={race.track} transform={transform} narrow={lane !== null} />
        <CornerLabels
          track={race.track}
          transform={transform}
          onClick={cameraMode === 'follow' ? null : (index) => mapCamera.current?.goToTurn(index)}
        />
        <DriverMarkers
          race={race}
          store={store}
          transform={transform}
          selectedDriver={selectedDriver}
          onClickDriver={onClickDriver}
          highlight={highlight}
          follow={cameraMode === 'follow'}
          onTop={scenic}
          lane={lane}
        />
        {highlight && <EventBeacon highlight={highlight} transform={transform} lane={lane} />}
        <CameraRig
          race={race}
          store={store}
          transform={transform}
          cameraMode={cameraMode}
          selectedDriver={selectedDriver}
          lane={lane}
        />
        <MapCamera
          ref={mapCamera}
          race={race}
          transform={transform}
          centre={centre}
          mode={cameraMode}
          highlight={highlight}
          onTurn={setTurn}
        />
        <CompassNeedle dialRef={dial} />
        <DrawnSignal key={race.meta.id} onDrawn={() => onDrawn(race.meta.id)} />
      </Canvas>

      <div role="status" data-testid="turn-status" className="sr-only">
        {turn && `Turn ${turn} in view.`}
      </div>

      {splash && (
        <div
          aria-hidden="true"
          data-testid="splash"
          onAnimationEnd={() => setSplash(false)}
          className="pointer-events-none absolute inset-0 z-50 flex animate-out flex-col items-center justify-center gap-2 bg-zinc-950/60 text-center fade-out-0 fill-mode-forwards delay-2500 duration-700"
        >
          <Hand className="size-8 text-zinc-300" strokeWidth={1.5} />
          <div className="text-lg font-medium text-zinc-100">Drag to move</div>
          <div className="text-sm text-zinc-300">
            <span className="pointer-coarse:hidden">Scroll to zoom · right-drag to rotate</span>
            <span className="hidden pointer-coarse:inline">
              Pinch to zoom · two fingers to rotate
            </span>
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 z-40 flex items-start justify-between p-3 sm:p-4">
        <div className="flex flex-col items-start gap-2">
          <div className="flex items-start gap-2">
            <div
              data-testid="track-card"
              className={`rounded-md border border-zinc-800/70 px-3 py-2 backdrop-blur ${panel} ${tightWhenLow}`}
            >
              <div className={`text-[10px] uppercase tracking-[0.2em] text-zinc-600 ${hideWhenLow}`}>Track</div>
              <div className="text-[14px] font-medium text-zinc-200">
                {race.meta.circuitName}
                {/* The race picker has the year too; the smallest phones need the width for the compass. */}
                <span className="text-zinc-600 [@container(max-width:359px)]:hidden">
                  {' '}
                  · {race.meta.year}
                </span>
              </div>
              <LocalTime race={race} />
              <div className={`telemetry mt-1 text-[10px] text-zinc-500 ${hideWhenLow}`}>
                {(race.track.length / 1000).toFixed(2)} km · {ELEVATION}× elevation
              </div>
            </div>
            <Compass
              dialRef={dial}
              onClick={cameraMode === 'follow' ? null : () => mapCamera.current?.northUp()}
              className={`${panel} ${smallWhenLow}`}
            />
          </div>
          <DataWarning meta={race.meta} />
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className={`flex items-center gap-2 rounded-full border border-zinc-800/70 px-2.5 py-1.5 text-[10px] uppercase tracking-[0.16em] text-zinc-500 backdrop-blur ${panel}`}>
            <span className={`size-1.5 rounded-full ${statusMeta.dot}`} />
            {statusMeta.short}
          </div>
          <WeatherNumbers race={race} className={panel} />
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex items-end justify-between gap-3 p-3 sm:p-4">
        {cameraMode === 'follow' ? (
          <CarTelemetry race={race} selectedDriver={selectedDriver} />
        ) : (
          <div className={`rounded border border-zinc-800/60 px-3 py-1.5 text-[11px] text-zinc-500 backdrop-blur ${scenic ? panel : 'bg-zinc-950/60'}`}>
            <div className="pointer-coarse:hidden">
              Drag to move · scroll to zoom · right-drag to rotate
            </div>
            <div className="hidden pointer-coarse:block">
              Drag to move · pinch to zoom · two fingers to rotate
            </div>
            {race.track.corners.length > 0 && (
              <div className="mt-1 hidden sm:block">Click a turn or press T to go to it</div>
            )}
            <div className="mt-1 hidden text-[11px] text-zinc-500 sm:block">
              Space play/pause · ↑↓ driver · ←→ event
            </div>
            <div className="hidden text-[11px] text-zinc-500 sm:block">
              Home whole circuit · N north up · Enter follows the selected driver
            </div>
          </div>
        )}
        <div
          className={`flex flex-col items-end gap-1 text-right text-[11px] ${scenic ? `rounded px-2 py-1 text-zinc-400 ${panel}` : 'text-zinc-500'}`}
        >
          <div className="hidden sm:block">
            {race.track.corners.length} turns · {race.drivers.length} drivers
          </div>
          {scenic && (
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
              className="pointer-events-auto rounded text-[10px] text-zinc-400 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
            >
              © OpenStreetMap contributors
            </a>
          )}
        </div>
      </div>
    </div>
  )
}

/** Reports the first drawn frame. That frame is the slow one: it sends the scene to the graphics chip. */
function DrawnSignal({ onDrawn }: { onDrawn: () => void }) {
  const frames = useRef(0)
  // Runs before each frame is drawn, so on the second run the first one is done.
  useFrame(() => {
    frames.current += 1
    if (frames.current === 2) onDrawn()
  })
  return null
}

/** The dark sky and the ground grid of the Simple style. */
function PlainSky({ visible }: { visible: boolean }) {
  const mesh = useRef<THREE.Mesh>(null)
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          top: { value: new THREE.Color('#09090b') },
          horizon: { value: new THREE.Color('#1c1c22') },
          line: { value: new THREE.Color('#3f3f46') },
          bottom: { value: new THREE.Color('#0b0b0e') },
          minor: { value: new THREE.Color('#1f1f25') },
          major: { value: new THREE.Color('#2a2a31') },
          ground: { value: new THREE.Color('#0b0b0e') },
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
          uniform vec3 top;
          uniform vec3 horizon;
          uniform vec3 line;
          uniform vec3 bottom;
          uniform vec3 minor;
          uniform vec3 major;
          uniform vec3 ground;
          uniform float groundY;
          varying vec3 vWorldPosition;

          float gridLine(vec2 coord) {
            vec2 width = fwidth(coord);
            vec2 distance = abs(fract(coord - 0.5) - 0.5) / width;
            return 1.0 - min(min(distance.x, distance.y), 1.0);
          }

          void main() {
            vec3 direction = normalize(vWorldPosition - cameraPosition);
            float height = direction.y;
            vec3 color = mix(horizon, top, smoothstep(0.0, 0.22, height));
            color = mix(color, bottom, smoothstep(0.0, 0.08, -height));
            color = mix(color, line, exp(-abs(height) * 90.0) * 0.8);

            if (height < -0.0001) {
              float distance = clamp((groundY - cameraPosition.y) / height, 0.0, 2000.0);
              vec2 point = cameraPosition.xz + direction.xz * distance;
              float fade = 1.0 - smoothstep(450.0, 1100.0, distance);
              float minorLine = gridLine(point / 10.0);
              float majorLine = gridLine(point / 50.0);
              float alpha = max(minorLine * 0.5, majorLine * 0.9) * fade;
              color = mix(color, mix(minor, major, majorLine), alpha);
            }

            gl_FragColor = vec4(color, 1.0);
            #include <colorspace_fragment>
          }
        `,
      }),
    [],
  )

  useEffect(() => () => material.dispose(), [material])

  // Keep the dome centred on the camera so the far plane never clips a hole in the sky.
  useFrame(({ camera }) => {
    mesh.current?.position.copy(camera.position)
  })

  return (
    <mesh ref={mesh} material={material} renderOrder={-1} frustumCulled={false} visible={visible}>
      <sphereGeometry args={[600, 32, 16]} />
    </mesh>
  )
}

/** Width of each track edge line, as a fraction of the track width. */
const EDGE_WIDTH = 0.06
/** Opacity of the elevation curtain at the track; it fades to nothing at the ground. */
const CURTAIN_OPACITY = 0.35
/** Bridge walls sit just outside the track edge lines, so the two surfaces never overlap. */
const BRIDGE_EDGE = 1.04

type TrackSample = { point: THREE.Vector3; normal: THREE.Vector3 }

/** The centre line of the track at even steps, with the direction across it. */
function sampleTrack(track: RaceData['track'], transform: SceneTransform): TrackSample[] {
  const points = track.points.map((point) => new THREE.Vector3(...transform.point(point)))
  if (points.length > 2 && points[0].distanceToSquared(points[points.length - 1]) < 0.001) {
    points.pop()
  }
  const curve = new THREE.CatmullRomCurve3(points, true, 'centripetal', 0.5)
  const segments = 900
  return Array.from({ length: segments }, (_, index) => {
    const point = curve.getPointAt(index / segments)
    const tangent = curve.getTangentAt(index / segments)
    const normal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize()
    if (normal.lengthSq() < 0.001) normal.set(1, 0, 0)
    return { point, normal }
  })
}

function Track({
  samples,
  transform,
  curtain: showCurtain,
  outline,
  wetTrack,
}: {
  samples: TrackSample[]
  transform: SceneTransform
  /** Whether to draw the elevation curtain; solid ground replaces it. */
  curtain: boolean
  /** Whether the edge lines show faintly through hills in front of the track. */
  outline: boolean
  /** How wet the road is. */
  wetTrack: WetTrack
}) {
  const surface = useMemo(
    () =>
      wettable(
        new THREE.MeshStandardMaterial({
          color: '#2a2a31',
          emissive: '#0b0b0e',
          roughness: 0.85,
          metalness: 0.15,
          side: THREE.DoubleSide,
        }),
        wetTrack,
      ),
    [wetTrack],
  )
  useEffect(() => () => surface.dispose(), [surface])
  const { road, edges, curtain, bridge } = useMemo(() => {
    const segments = samples.length
    // Where the track passes over itself, each edge has a span with a bridge instead of a curtain.
    const centre = samples.map(({ point }) => point)
    const crossover = findCrossover(centre)
    const reach = trackReach(centre, transform.halfWidth, crossover)
    // A trimmed side moves inwards as a whole, so its track edge line keeps its width.
    const at = (index: number, offset: number) => {
      const wrapped = (index + segments) % segments
      const { point, normal } = samples[wrapped]
      const { left, right } = reach[wrapped]
      const trim = offset > 0 ? left - transform.halfWidth : transform.halfWidth - right
      return point.clone().addScaledVector(normal, offset * transform.halfWidth + (offset && trim))
    }
    const spans = crossover
      ? [1, -1].map((offset) => {
          const near = Array.from(
            { length: BRIDGE_REACH * 2 + 1 },
            (_, index) => index - BRIDGE_REACH,
          )
          const over = near
            .map((step) => crossover.upper + step)
            .filter((index) => {
              const edge = at(index, offset)
              return near.some((step) => {
                const below = at(crossover.lower + step, 0)
                return Math.hypot(edge.x - below.x, edge.z - below.z) < transform.halfWidth * 1.3
              })
            })
          return { offset, start: over[0], end: over[over.length - 1] }
        })
      : []
    // A closed band between two offsets from the centre line, as fractions of the half width.
    const band = (from: number, to: number, toGround = false) => {
      const span = toGround ? spans.find(({ offset }) => offset === from) : undefined
      const vertices: number[] = []
      const colors: number[] = []
      const indices: number[] = []
      samples.forEach((_, index) => {
        const a = at(index, from)
        const b = at(index, to)
        vertices.push(a.x, a.y, a.z, b.x, toGround ? GROUND_Y : b.y, b.z)
        colors.push(1, 1, 1, 1, 1, 1, 1, toGround ? 0 : 1)
        if (span && (index - span.start + segments) % segments < span.end - span.start) return
        const next = (index + 1) % segments
        indices.push(index * 2, next * 2, index * 2 + 1, index * 2 + 1, next * 2, next * 2 + 1)
      })
      const buffer = new THREE.BufferGeometry()
      buffer.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
      buffer.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
      buffer.setIndex(indices)
      buffer.computeVertexNormals()
      return buffer
    }
    const bridgeGeometry = () => {
      const vertices: number[] = []
      const wall = (a: THREE.Vector3, b: THREE.Vector3, up: number, bottom: number | null) => {
        const [aTop, bTop] = [a.y + up, b.y + up]
        const [aLow, bLow] = bottom === null ? [GROUND_Y, GROUND_Y] : [a.y - bottom, b.y - bottom]
        vertices.push(a.x, aTop, a.z, a.x, aLow, a.z, b.x, bTop, b.z)
        vertices.push(b.x, bTop, b.z, a.x, aLow, a.z, b.x, bLow, b.z)
      }
      for (const { offset, start, end } of spans) {
        for (let index = start; index < end; index += 1) {
          wall(at(index, offset * BRIDGE_EDGE), at(index + 1, offset * BRIDGE_EDGE), 0.18, 0.22)
        }
      }
      const [left, right] = spans
      wall(at(left.start, BRIDGE_EDGE), at(right.start, -BRIDGE_EDGE), -0.02, null)
      wall(at(left.end, BRIDGE_EDGE), at(right.end, -BRIDGE_EDGE), -0.02, null)
      const buffer = new THREE.BufferGeometry()
      buffer.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
      buffer.computeVertexNormals()
      return buffer
    }
    const edge = 1 - EDGE_WIDTH * 2
    return {
      bridge: crossover ? bridgeGeometry() : null,
      road: band(edge, -edge),
      edges: [band(1, edge), band(-edge, -1)],
      curtain: [band(1, 1, true), band(-1, -1, true)],
    }
  }, [samples, transform.halfWidth])

  useEffect(() => {
    return () => {
      for (const buffer of [road, ...edges, ...curtain]) buffer.dispose()
      bridge?.dispose()
    }
  }, [road, edges, curtain, bridge])

  return (
    <group>
      <mesh geometry={road} material={surface} castShadow receiveShadow />
      {edges.map((buffer) => (
        <mesh key={buffer.uuid} geometry={buffer}>
          <meshBasicMaterial color="#f4f4f5" side={THREE.DoubleSide} />
        </mesh>
      ))}
      {edges.map((buffer) => (
        <mesh key={buffer.uuid} geometry={buffer} visible={outline} renderOrder={1}>
          <meshBasicMaterial
            color="#f4f4f5"
            transparent
            opacity={0.22}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
      {bridge && (
        <mesh geometry={bridge} castShadow receiveShadow>
          <meshStandardMaterial color="#71717a" roughness={0.9} side={THREE.DoubleSide} />
        </mesh>
      )}
      {curtain.map((buffer) => (
        <mesh key={buffer.uuid} geometry={buffer} renderOrder={-1} visible={showCurtain}>
          <meshBasicMaterial
            color="#3f3f46"
            vertexColors
            transparent
            opacity={CURTAIN_OPACITY}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  )
}

function checkerTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 32
  const context = canvas.getContext('2d')
  if (context) {
    const size = 16
    for (let x = 0; x < canvas.width / size; x += 1) {
      for (let y = 0; y < canvas.height / size; y += 1) {
        context.fillStyle = (x + y) % 2 === 0 ? '#e4e4e7' : '#18181b'
        context.fillRect(x * size, y * size, size, size)
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  return texture
}

function StartFinish({
  track,
  transform,
  narrow,
}: {
  track: RaceData['track']
  transform: SceneTransform
  /** Keeps the posts beside the road, clear of the pit lane. */
  narrow: boolean
}) {
  const post = transform.halfWidth * (narrow ? 1.06 : 1.7)
  const start = transform.point(track.start)
  const points = useMemo(
    () => track.points.map((point) => new THREE.Vector3(...transform.point(point))),
    [track.points, transform],
  )
  const curve = useMemo(
    () => new THREE.CatmullRomCurve3(points, true, 'centripetal', 0.5),
    [points],
  )
  const tangent = curve.getTangentAt(0)
  const rotation = Math.atan2(tangent.x, tangent.z)
  const texture = useMemo(() => checkerTexture(), [])

  return (
    <group position={[start[0], start[1], start[2]]} rotation={[0, rotation, 0]}>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[transform.halfWidth * (narrow ? 2 : 2.4), 2.4]} />
        <meshBasicMaterial map={texture} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[-post, 2.4, 0]} castShadow>
        <boxGeometry args={[0.12, 4.8, 0.12]} />
        <meshStandardMaterial color="#71717a" />
      </mesh>
      <mesh position={[post, 2.4, 0]} castShadow>
        <boxGeometry args={[0.12, 4.8, 0.12]} />
        <meshStandardMaterial color="#71717a" />
      </mesh>
      <mesh position={[0, 4.8, 0]} castShadow>
        <boxGeometry args={[post * 2 + 0.2, 0.28, 0.18]} />
        <meshStandardMaterial color="#a1a1aa" />
      </mesh>
      <mesh position={[0, 4.8, 0]}>
        <planeGeometry args={[transform.halfWidth * 2.2, 0.55]} />
        <meshBasicMaterial map={texture} side={THREE.DoubleSide} />
      </mesh>
    </group>
  )
}

/**
 * HTML at a place in the scene. It stays in one container: by default drei moves it to another once
 * the canvas has its events, and the first label on the page loses its content on the way.
 */
function Label(props: Omit<ComponentProps<typeof Html>, 'portal'>) {
  const canvas = useThree((state) => state.gl.domElement)
  const portal = useMemo(() => ({ current: canvas.parentElement! }), [canvas])
  return <Html portal={portal} {...props} />
}

function CornerLabels({
  track,
  transform,
  onClick,
}: {
  track: RaceData['track']
  transform: SceneTransform
  /** Goes to a turn, by its place in the list of corners; null where turns are only labels. */
  onClick: ((index: number) => void) | null
}) {
  return (
    <>
      {track.corners.map((corner, index) => {
        const [x, y, z] = transform.point([corner.x, corner.y, corner.z])
        return (
          <group key={corner.n} position={[x, y, z]}>
            <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.08, 0.14, 16]} />
              <meshBasicMaterial color="#52525b" transparent opacity={0.7} />
            </mesh>
            <Label position={[0, 0.6, 0]} center zIndexRange={[8, 0]}>
              <span
                aria-hidden="true"
                data-corner-marker={corner.n}
                onClick={onClick ? () => onClick(index) : undefined}
                title={onClick ? `Go to turn ${corner.n}` : undefined}
                // The invisible edge makes a label easier to hit by touch. A mouse needs none, and the
                // edge would cover the labels beside it.
                className={`relative select-none rounded border border-zinc-700/60 bg-zinc-950/80 px-1.5 py-0.5 text-[9px] font-medium text-zinc-400 pointer-coarse:before:absolute pointer-coarse:before:-inset-2 ${
                  onClick
                    ? 'pointer-events-auto cursor-pointer hover:border-zinc-500 hover:text-zinc-100'
                    : 'pointer-events-none'
                }`}
              >
                T{corner.n}
              </span>
            </Label>
          </group>
        )
      })}
    </>
  )
}

/** Where a car is drawn. A car in the pits moves with the pit lane, which is drawn further out. */
function placeCar(
  race: RaceData,
  driver: DriverData,
  time: number,
  transform: SceneTransform,
  lane: PitLane | null,
) {
  const sample = sampleDriver(driver, time, race.time.step)
  const car = new THREE.Vector3(...transform.point([sample.x, sample.y, sample.z]))
  if (!lane || !isPitting(race, driver.code, time)) return car
  const shift = pitShift(lane, car.x, car.z)
  return car.set(car.x + shift.x, car.y, car.z + shift.z)
}

function DriverMarkers({
  race,
  store,
  transform,
  selectedDriver,
  onClickDriver,
  highlight,
  follow,
  onTop,
  lane,
}: {
  race: RaceData
  store: PlaybackStore
  transform: SceneTransform
  selectedDriver: string | null
  onClickDriver: (code: string) => void
  highlight: HighlightEvent | null
  follow: boolean
  /** Draws the dots over everything, so the scenery never hides a car. */
  onTop: boolean
  lane: PitLane | null
}) {
  const overtake = highlight?.kind === 'overtake' ? highlight.event : null
  const rival =
    overtake?.overtakingDriver === selectedDriver
      ? overtake?.overtakenDriver
      : overtake?.overtakenDriver === selectedDriver
        ? overtake?.overtakingDriver
        : undefined

  return (
    <>
      {race.drivers.map((driver) => (
        <DriverMarker
          key={driver.code}
          driver={driver}
          race={race}
          store={store}
          transform={transform}
          selected={selectedDriver === driver.code}
          dimmed={
            Boolean(selectedDriver) && selectedDriver !== driver.code && rival !== driver.code
          }
          follow={follow}
          onTop={onTop}
          lane={lane}
          labelOffset={
            !follow || !rival
              ? 0
              : driver.code === selectedDriver
                ? -58
                : driver.code === rival
                  ? 58
                  : 0
          }
          onSelect={() => onClickDriver(driver.code)}
        />
      ))}
    </>
  )
}

/** Closer to the camera than this, in scene units, a dot keeps its size on the screen. */
const DOT_REACH = 12

function DriverMarker({
  driver,
  race,
  store,
  transform,
  selected,
  dimmed,
  follow,
  onTop,
  lane,
  labelOffset,
  onSelect,
}: {
  driver: DriverData
  race: RaceData
  store: PlaybackStore
  transform: SceneTransform
  selected: boolean
  dimmed: boolean
  follow: boolean
  onTop: boolean
  lane: PitLane | null
  /** Pixels to move the label beside the dot, so a battle's labels never cover either car. */
  labelOffset: number
  onSelect: () => void
}) {
  const group = useRef<THREE.Group>(null)
  const label = useRef<HTMLDivElement>(null)
  const color = `#${driver.color}`

  useFrame(({ camera }) => {
    if (!group.current) return
    const time = store.time
    const active = time >= driver.first && time <= driver.last
    group.current.visible = active
    if (label.current) label.current.style.opacity = active ? (dimmed ? '0.45' : '1') : '0'
    if (!active) return
    const car = placeCar(race, driver, time, transform, lane)
    group.current.position.set(car.x, car.y + 0.35, car.z)
    // Up close a dot stops growing, or it would hide the turn.
    const near = follow ? 1 : Math.min(1, camera.position.distanceTo(group.current.position) / DOT_REACH)
    group.current.scale.setScalar(near * (selected && !follow ? 1.45 : dimmed ? 0.82 : 1))
  })

  return (
    <group ref={group}>
      <mesh
        onClick={(event) => {
          event.stopPropagation()
          onSelect()
        }}
        onPointerOver={() => {
          document.body.style.cursor = 'pointer'
        }}
        onPointerOut={() => {
          document.body.style.cursor = 'auto'
        }}
      >
        <sphereGeometry args={[0.7, 8, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <mesh renderOrder={onTop ? 1 : 0}>
        <sphereGeometry args={[0.23, 16, 16]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={dimmed ? 0.5 : 1}
          depthWrite
          depthTest={!onTop}
        />
      </mesh>
      <mesh scale={[1.9, 1.9, 1.9]} visible={!(selected && follow)}>
        <sphereGeometry args={[0.23, 12, 12]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={selected ? 0.32 : dimmed ? 0.05 : 0.14}
          depthWrite={false}
        />
      </mesh>
      {selected && (
        <mesh position={[0, -0.32, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.42, 0.6, 40]} />
          <meshBasicMaterial color={color} transparent opacity={0.7} depthWrite={false} />
        </mesh>
      )}
      <Label position={[0, labelOffset ? 0 : 0.95, 0]} center zIndexRange={[20, 0]}>
        <div
          ref={label}
          aria-hidden="true"
          data-driver-marker={driver.code}
          onClick={() => onSelect()}
          title={`Select ${driver.code}`}
          className="pointer-events-auto cursor-pointer select-none whitespace-nowrap rounded border bg-zinc-950/85 px-1.5 py-0.5 text-[10px] font-semibold leading-none tracking-wide text-zinc-100 backdrop-blur-sm"
          style={{ borderColor: color, translate: `${labelOffset}px` }}
        >
          {driver.code}
        </div>
      </Label>
    </group>
  )
}

/** The chase camera, in scene units: far enough back and up to see a car ahead over the followed one. */
const CHASE_DISTANCE = 7
const CHASE_HEIGHT = 3.5
const CHASE_LOOK_AHEAD = 2.5
/** How fast the camera swings to its place behind the car, per second of real time. */
const CHASE_DAMPING = 4
/** A larger step in playback time between two rendered frames is a seek, even at 20×. */
const SEEK_SECONDS = 5

/** Chases the followed driver. The other views have their own camera. */
function CameraRig({
  race,
  store,
  transform,
  cameraMode,
  selectedDriver,
  lane,
}: {
  race: RaceData
  store: PlaybackStore
  transform: SceneTransform
  cameraMode: CameraMode
  selectedDriver: string | null
  lane: PitLane | null
}) {
  const camera = useThree((state) => state.camera)
  /** The point the chase camera looks at. */
  const focus = useRef(new THREE.Vector3())
  const chase = useRef<{
    driver: DriverData
    time: number
    car: THREE.Vector3
    heading: Heading
  } | null>(null)

  // Before the other frame callbacks, which place labels and fade the scenery for this camera.
  useFrame((_, delta) => {
    if (cameraMode !== 'follow') {
      chase.current = null
      return
    }
    const index = Math.max(
      0,
      Math.min(race.time.count - 1, Math.floor(store.time / race.time.step)),
    )
    const driver =
      race.drivers.find((item) => item.code === selectedDriver) ??
      race.drivers.find((item) => item.pos[index] === 1)
    if (!driver) return
    const time = store.time
    const sample = sampleDriver(driver, time, race.time.step)
    const car = placeCar(race, driver, time, transform, lane)
    const recorded = transform.point([sample.x, sample.y, sample.z])
    // A seek, another driver or another race makes the last heading belong to another place.
    const previous = chase.current?.driver === driver ? chase.current : null
    const sought = previous !== null && Math.abs(time - previous.time) > SEEK_SECONDS
    const track = transform.direction([sample.x, sample.y, sample.z])
    const heading = chaseHeading(
      sample,
      sampleDriver(driver, time + 1, race.time.step),
      track,
      previous && !sought ? previous.heading : track,
    )
    if (previous) {
      // Travel with the car, so the smoothing below only swings the camera and never trails behind.
      const travelled = car.clone().sub(previous.car)
      camera.position.add(travelled)
      focus.current.add(travelled)
    }
    if (!chase.current) {
      // Starts from what the last view looked at, so the camera swings to the car.
      camera.getWorldDirection(focus.current).multiplyScalar(CHASE_DISTANCE).add(camera.position)
    }
    chase.current = { driver, time, car, heading }

    // Both ends follow the track surface, so a steep hill never hides the car.
    const onTrack = (distance: number) => {
      const feed = distance / transform.scale
      return new THREE.Vector3(
        ...transform.point([sample.x + heading[0] * feed, sample.y + heading[1] * feed, sample.z]),
      ).add(new THREE.Vector3(car.x - recorded[0], 0, car.z - recorded[2]))
    }
    const desired = onTrack(-CHASE_DISTANCE)
    desired.y = Math.max(car.y, desired.y) + CHASE_HEIGHT
    const swing = 1 - Math.exp(-CHASE_DAMPING * delta)
    camera.position.lerp(desired, swing)
    focus.current.lerp(onTrack(CHASE_LOOK_AHEAD), swing)
    camera.lookAt(focus.current)
  }, -1)

  return null
}

function EventBeacon({
  highlight,
  transform,
  lane,
}: {
  highlight: HighlightEvent
  transform: SceneTransform
  lane: PitLane | null
}) {
  const ring = useRef<THREE.Mesh>(null)
  const material = useRef<THREE.MeshBasicMaterial>(null)
  const point = highlight.event
  const [x, y, z] = transform.point([point.x, point.y, point.z])
  const shift = lane && highlight.kind === 'pit' ? pitShift(lane, x, z) : { x: 0, z: 0 }
  // Pit banner: the stop duration leads; an unknown duration is left out.
  const label =
    highlight.kind === 'overtake' ? (
      `LAP ${highlight.event.lap} · ${highlight.event.locationLabel}`
    ) : highlight.kind === 'retirement' ? (
      `LAP ${highlight.event.lap} · RETIRED`
    ) : highlight.kind === 'fastest' ? (
      `LAP ${highlight.event.lap} · FASTEST LAP · ${formatLapTime(highlight.event.lapTime)}`
    ) : highlight.kind === 'penalty' ? (
      `LAP ${highlight.event.lap} · ${highlight.event.kind === 'served' ? 'SERVED ' : ''}${formatPenalty(highlight.event).toUpperCase()}`
    ) : highlight.kind === 'investigation' ? (
      `LAP ${highlight.event.lap} · ${STEWARD_LABELS[highlight.event.kind].toUpperCase()}`
    ) : (
      <>
        {`LAP ${highlight.event.lap} · PIT`}
        {highlight.event.stopDuration !== null && (
          <>
            {' · '}
            <span className="telemetry text-[11px] font-bold text-amber-400">
              {formatSeconds(highlight.event.stopDuration)}
            </span>
          </>
        )}
        {highlight.event.laneDuration !== null && (
          <span className="text-zinc-400">
            {` · pit lane ${formatSeconds(highlight.event.laneDuration)}`}
          </span>
        )}
      </>
    )

  useFrame((state) => {
    if (!ring.current || !material.current) return
    const pulse = (Math.sin(state.clock.elapsedTime * 4.2) + 1) / 2
    ring.current.scale.setScalar(1 + pulse * 0.8)
    material.current.opacity = 0.8 - pulse * 0.45
  })

  return (
    <group position={[x + shift.x, y, z + shift.z]}>
      <mesh ref={ring} position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.55, 0.85, 48]} />
        <meshBasicMaterial
          ref={material}
          color="#f59e0b"
          transparent
          opacity={0.8}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[0, 2.4, 0]}>
        <cylinderGeometry args={[0.035, 0.035, 4.8, 8]} />
        <meshBasicMaterial color="#f59e0b" transparent opacity={0.25} depthWrite={false} />
      </mesh>
      <Label position={[0, 2.2, 0]} center zIndexRange={[30, 0]}>
        <div
          aria-hidden="true"
          className="pointer-events-none select-none whitespace-nowrap rounded border border-amber-500/40 bg-zinc-950/90 px-2 py-0.5 text-[9px] font-medium tracking-wide text-amber-300 backdrop-blur"
        >
          {label}
        </div>
      </Label>
    </group>
  )
}
