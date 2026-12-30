import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { Buildings } from '@/components/Buildings'
import { findCrossover } from '@/lib/scene'
import {
  acrossTrack,
  barrierPieces,
  GARAGE_DEPTH,
  GARAGE_GAP,
  GRASS,
  kerbRuns,
  LAND_SIZE,
  LANE_DROP,
  LANE_WIDTH,
  makeLand,
  roadSides,
} from '@/lib/scenery'
import type { Land, Layout, PitLane } from '@/lib/scenery'
import type { Light } from '@/lib/sunlight'
import { fadingMaterials, makeTrackMask } from '@/lib/trackMask'
import type { TrackMask } from '@/lib/trackMask'
import { wettable } from '@/lib/wetTrack'
import type { WetTrack } from '@/lib/wetTrack'

// Sizes in scene units. Heights are exaggerated to match the track, which is drawn too wide.
const BARRIER_HEIGHT = 0.24
const STAND_FRONT = 0.3
const STAND_BACK = 1.3
const GARAGE_HEIGHT = 0.5
const TREE_HEIGHT = 0.9
/** Rows of seats in a grandstand, from front to back. */
const SEAT_ROWS = 7
/** Garages in the pits: two for each of the ten teams. */
const GARAGES = 20
/** How much stays visible in front of the road. A wall is thin, so any less looks like a gap. */
const BARRIER_GHOST = 0.2
const GHOST = 0.07

const GRAVEL = '#8a7a5c'
const RUNOFF = '#565963'
const TREE_COLORS = ['#456b50', '#3b5c45', '#527a5a', '#42603f'].map((color) => new THREE.Color(color))

/** Pixels of the picture painted on the ground. */
const PAINT_PIXELS = 2048

/** A stable number from 0 to 1 for each index, so the scenery looks the same on every visit. */
const vary = (index: number) => Math.abs(Math.sin(index * 127.1 + 11.7) * 43758.5453) % 1

function geometry(vertices: number[], uvs?: number[]) {
  const buffer = new THREE.BufferGeometry()
  buffer.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  if (uvs) buffer.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  buffer.computeVertexNormals()
  return buffer
}

type Corner = [x: number, y: number, z: number]

/** Two triangles for the four corners of a surface, given in order around it. */
function quad(vertices: number[], a: Corner, b: Corner, c: Corner, d: Corner) {
  vertices.push(...a, ...b, ...c, ...c, ...d, ...a)
}

function canvasTexture(width: number, height: number, paint: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) paint(context)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** The ground seen from above: grass, with the runoff and the gravel traps painted on it. */
function groundTexture({ points, normals, halfWidth, barrier, runoff, gravel }: Layout) {
  return canvasTexture(PAINT_PIXELS, PAINT_PIXELS, (context) => {
    context.fillStyle = GRASS
    context.fillRect(0, 0, PAINT_PIXELS, PAINT_PIXELS)
    context.scale(PAINT_PIXELS / (LAND_SIZE * 2), PAINT_PIXELS / (LAND_SIZE * 2))
    context.translate(LAND_SIZE, LAND_SIZE)
    const fill = (outline: { x: number; z: number }[], color: string) => {
      context.beginPath()
      outline.forEach(({ x, z }) => context.lineTo(x, z))
      context.closePath()
      context.fillStyle = color
      context.fill()
    }
    for (const side of [0, 1]) {
      const beside = (index: number, reach: number) => {
        const out = side === 0 ? reach : -reach
        return {
          x: points[index].x + normals[index].x * out,
          z: points[index].z + normals[index].z * out,
        }
      }
      runoff[side].forEach((paved, index) => {
        if (!paved) return
        // Overlaps its neighbours a little, so no grass shows between two pieces.
        const from = (index + points.length - 1) % points.length
        const to = (index + 1) % points.length
        fill(
          [
            beside(from, halfWidth * 0.8),
            beside(to, halfWidth * 0.8),
            beside(to, barrier[side][to]),
            beside(from, barrier[side][from]),
          ],
          RUNOFF,
        )
      })
    }
    for (const ring of gravel) fill(ring, GRAVEL)
  })
}

function landGeometry({ lines, heights }: Land) {
  const size = lines.length
  const vertices: number[] = []
  const colors: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  lines.forEach((z, row) => {
    lines.forEach((x, column) => {
      const at = row * size + column
      vertices.push(x, heights[at], z)
      colors.push(1, 1, 1, 1 - THREE.MathUtils.smoothstep(Math.hypot(x, z), 70, 220))
      uvs.push((x + LAND_SIZE) / (LAND_SIZE * 2), 1 - (z + LAND_SIZE) / (LAND_SIZE * 2))
      if (row === size - 1 || column === size - 1) return
      indices.push(at, at + size, at + 1, at + 1, at + size, at + size + 1)
    })
  })
  const buffer = new THREE.BufferGeometry()
  buffer.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  buffer.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4))
  buffer.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  buffer.setIndex(indices)
  buffer.computeVertexNormals()
  return buffer
}

type Wall = { x: number; z: number; top: number }

/** Upright walls from the land up to their top. */
function wallGeometry(pieces: Wall[][], land: Land) {
  const vertices: number[] = []
  for (const [a, b] of pieces) {
    const [aLow, bLow] = [a, b].map(({ x, z }) => land.height(x, z) - 0.1)
    quad(vertices, [a.x, a.top, a.z], [a.x, aLow, a.z], [b.x, bLow, b.z], [b.x, b.top, b.z])
  }
  return geometry(vertices)
}

function barrierGeometry(layout: Layout, land: Land) {
  const pieces = barrierPieces(layout).map((piece) =>
    piece.map(({ x, y, z, close }) => {
      const floor = land.height(x, z)
      // Next to the road it is as high as the road. Further out it stands on the land.
      return { x, z, top: Math.max(floor, close ? y : Math.min(y, floor + 0.4)) + BARRIER_HEIGHT }
    }),
  )
  return wallGeometry(pieces, land)
}

/** The sides of the road where it stands above the land, just under its surface. */
function sideGeometry(sides: ReturnType<typeof roadSides>, land: Land) {
  return wallGeometry(
    sides.map((piece) => piece.map(({ x, y, z }) => ({ x, z, top: y - 0.02 }))),
    land,
  )
}

/** The red and the white pieces of every kerb. */
function kerbGeometry(layout: Layout) {
  const { points, normals, halfWidth } = layout
  const colors: [number[], number[]] = [[], []]
  for (const { steps, side } of kerbRuns(layout)) {
    for (let step = 0; step < steps.length - 1; step += 1) {
      const [from, to] = [steps[step], steps[step + 1]]
      if (to !== (from + 1) % points.length) continue
      const corner = (index: number, reach: number, up: number): Corner => [
        points[index].x + normals[index].x * side * halfWidth * reach,
        points[index].y + up,
        points[index].z + normals[index].z * side * halfWidth * reach,
      ]
      quad(
        colors[step % 2],
        corner(from, 0.98, 0.015),
        corner(to, 0.98, 0.015),
        corner(to, 1.16, 0.05),
        corner(from, 1.16, 0.05),
      )
    }
  }
  return colors.map((vertices) => geometry(vertices))
}

/** Every grandstand in two meshes: the seating that rises away from the track, and the walls. */
function standGeometry(stands: Layout['stands'], land: Land) {
  const seats: number[] = []
  const rows: number[] = []
  const walls: number[] = []
  for (const stand of stands) {
    const corners = stand.map((corner) => ({ ...corner, y: land.height(corner.x, corner.z) }))
    // One level for the whole grandstand, so a slope never bends it.
    const levels = corners.map(({ y }) => y)
    const floor = Math.min(Math.max(...levels), Math.min(...levels) + 0.8)
    const top = (rise: number) => floor + STAND_FRONT + (STAND_BACK - STAND_FRONT) * rise
    corners.forEach((a, index) => {
      const b = corners[(index + 1) % corners.length]
      quad(
        walls,
        [a.x, top(a.rise), a.z],
        [a.x, a.y - 0.2, a.z],
        [b.x, b.y - 0.2, b.z],
        [b.x, top(b.rise), b.z],
      )
    })
    const outline = corners.map(({ x, z }) => new THREE.Vector2(x, z))
    for (const triangle of THREE.ShapeUtils.triangulateShape(outline, [])) {
      for (const index of triangle) {
        const corner = corners[index]
        seats.push(corner.x, top(corner.rise), corner.z)
        rows.push(0, corner.rise * SEAT_ROWS)
      }
    }
  }
  return [geometry(seats, rows), geometry(walls)]
}

/** The pit lane with its two edge lines, and the row of garages: their fronts, and the rest. */
function pitGeometry(pit: PitLane, halfWidth: number) {
  const { boxes, garageSide } = pit
  const drawn = pit.drawn.map(({ x, y, z }) => ({ x, y: y - LANE_DROP, z }))
  const across = drawn.map((_, index) => acrossTrack(drawn, index, false))
  const corner = (index: number, offset: number, up: number): Corner => [
    drawn[index].x + across[index].x * offset,
    drawn[index].y + up,
    drawn[index].z + across[index].z * offset,
  ]
  const wide = halfWidth * LANE_WIDTH
  const lane: number[] = []
  const lines: number[] = []
  const strip = (vertices: number[], index: number, from: number, to: number, up: number) =>
    quad(
      vertices,
      corner(index, from, up),
      corner(index + 1, from, up),
      corner(index + 1, to, up),
      corner(index, to, up),
    )
  for (let index = 0; index < drawn.length - 1; index += 1) {
    strip(lane, index, -wide, wide, 0)
    // The lines stop before the lane goes under the road.
    if (index < 2 || index > drawn.length - 4) continue
    strip(lines, index, -wide, -wide * 0.88, 0.01)
    strip(lines, index, wide * 0.88, wide, 0.01)
  }

  const [first, last] = [Math.max(0, boxes[0] - 1), Math.min(drawn.length - 1, boxes[1] + 1)]
  const front = garageSide * (wide + GARAGE_GAP)
  const back = garageSide * (wide + GARAGE_GAP + GARAGE_DEPTH)
  const raised = (index: number, offset: number) => corner(index, offset, GARAGE_HEIGHT)
  const doors: number[] = []
  const doorUvs: number[] = []
  const shell: number[] = []
  for (let index = first; index < last; index += 1) {
    quad(doors, raised(index, front), corner(index, front, -0.3), corner(index + 1, front, -0.3), raised(index + 1, front))
    const [from, to] = [index, index + 1].map((at) => ((at - first) / (last - first)) * GARAGES)
    doorUvs.push(from, 1, from, 0, to, 0, to, 0, to, 1, from, 1)
    quad(shell, raised(index, front), raised(index + 1, front), raised(index + 1, back), raised(index, back))
    quad(shell, raised(index, back), corner(index, back, -0.3), corner(index + 1, back, -0.3), raised(index + 1, back))
  }
  for (const end of [first, last]) {
    quad(shell, raised(end, front), corner(end, front, -0.3), corner(end, back, -0.3), raised(end, back))
  }
  return [geometry(lane), geometry(lines), geometry(doors, doorUvs), geometry(shell)]
}

/** Light and dark stripes, one pair for each row of seats. */
function seatTexture() {
  const texture = canvasTexture(1, 8, (context) => {
    context.fillStyle = '#8494ad'
    context.fillRect(0, 0, 1, 5)
    context.fillStyle = '#48505f'
    context.fillRect(0, 5, 1, 3)
  })
  texture.wrapT = THREE.RepeatWrapping
  return texture
}

/** One garage: a dark opening in a light wall. */
function doorTexture() {
  const texture = canvasTexture(32, 32, (context) => {
    context.fillStyle = '#a1a1aa'
    context.fillRect(0, 0, 32, 32)
    context.fillStyle = '#18181b'
    context.fillRect(4, 10, 24, 22)
  })
  texture.wrapS = THREE.RepeatWrapping
  return texture
}

type Materials = ReturnType<typeof fadingMaterials>

/** A mesh that fades where it stands in front of the road. */
function Fading({ geometry, materials }: { geometry: THREE.BufferGeometry; materials: Materials }) {
  // Drawn twice, but one of them is enough for the shadow.
  return materials.map((material, index) => (
    <mesh
      key={material.uuid}
      geometry={geometry}
      material={material}
      castShadow={index === 0}
      receiveShadow
    />
  ))
}

type TreesProps = {
  trees: Layout['trees']
  land: Land
  material: THREE.Material
  castShadow: boolean
}

function Trees({ trees, land, material, castShadow }: TreesProps) {
  const mesh = useRef<THREE.InstancedMesh>(null)

  useLayoutEffect(() => {
    if (!mesh.current) return
    const tree = new THREE.Object3D()
    trees.forEach(({ x, z }, index) => {
      const height = TREE_HEIGHT * (0.7 + vary(index) * 0.6)
      const width = height * (0.32 + vary(index + 0.5) * 0.14)
      tree.position.set(x, land.height(x, z) + height * 0.45, z)
      tree.rotation.set(0, vary(index + 0.25) * Math.PI, 0)
      tree.scale.set(width, height / 2, width)
      tree.updateMatrix()
      mesh.current!.setMatrixAt(index, tree.matrix)
      mesh.current!.setColorAt(index, TREE_COLORS[index % TREE_COLORS.length])
    })
    mesh.current.instanceMatrix.needsUpdate = true
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true
    mesh.current.computeBoundingSphere()
  }, [trees, land])

  return (
    <instancedMesh
      key={trees.length}
      ref={mesh}
      args={[undefined, undefined, trees.length]}
      material={material}
      castShadow={castShadow}
      receiveShadow
    >
      <icosahedronGeometry args={[1, 0]} />
    </instancedMesh>
  )
}

/** The materials of the scenery that can stand in front of the road. */
function fadingScenery(mask: TrackMask, seating: THREE.Texture, door: THREE.Texture | null) {
  const side = THREE.DoubleSide
  return {
    barrier: fadingMaterials(mask, 'road', BARRIER_GHOST, { color: '#8b8b94', side }),
    walls: fadingMaterials(mask, 'road', GHOST, { color: '#52525b', side }),
    seats: fadingMaterials(mask, 'road', GHOST, { map: seating, side }),
    doors: fadingMaterials(mask, 'road', GHOST, { map: door, side }),
    garages: fadingMaterials(mask, 'road', GHOST, { color: '#71717a', side }),
    trees: fadingMaterials(mask, 'road', GHOST, { flatShading: true }),
  }
}

/** Everything drawn once for a circuit, with what it holds on the graphics card. */
function build(layout: Layout) {
  const crossover = findCrossover(layout.points)
  const land = makeLand(layout.points, layout.halfWidth, crossover, layout.lane)
  const [redKerbs, whiteKerbs] = kerbGeometry(layout)
  const [seats, walls] = standGeometry(layout.stands, land)
  const [lane, laneLines, doors, garages] = layout.lane
    ? pitGeometry(layout.lane, layout.halfWidth)
    : []
  const surface = landGeometry(land)
  const mask = makeTrackMask(layout, surface)
  const seating = seatTexture()
  const door = lane ? doorTexture() : null
  return {
    land,
    mask,
    materials: fadingScenery(mask, seating, door),
    surface,
    paint: groundTexture(layout),
    barrier: barrierGeometry(layout, land),
    sides: sideGeometry(roadSides(layout, land, crossover), land),
    redKerbs,
    whiteKerbs,
    seats,
    walls,
    seating,
    pit: lane && door && { lane, laneLines, doors, garages, door },
  }
}

type SceneryProps = {
  layout: Layout
  visible: boolean
  /** Whether the camera follows a car, close to the ground. */
  follow: boolean
  /** The light of the current frame. */
  lightRef: RefObject<Light | null>
  /** How wet the pit lane is. */
  wetTrack: WetTrack
}

export function Scenery({ layout, visible, follow, lightRef, wetTrack }: SceneryProps) {
  const parts = useMemo(() => build(layout), [layout])
  const laneMaterial = useMemo(
    () => wettable(new THREE.MeshLambertMaterial({ color: '#383840', side: THREE.DoubleSide }), wetTrack),
    [wetTrack],
  )
  useEffect(() => () => laneMaterial.dispose(), [laneMaterial])

  useEffect(
    () => () => {
      const { land: _, pit, materials, ...own } = parts
      const all = [...Object.values(own), ...Object.values(pit ?? {}), ...Object.values(materials).flat()]
      for (const part of all) part.dispose()
    },
    [parts],
  )

  useFrame(({ gl, camera }) => {
    if (visible) parts.mask.draw(gl, camera, follow)
  })

  const { pit, materials } = parts
  return (
    <group visible={visible}>
      <mesh geometry={parts.surface} renderOrder={-1} castShadow receiveShadow>
        <meshLambertMaterial map={parts.paint} vertexColors transparent shadowSide={THREE.FrontSide} />
      </mesh>
      <Fading geometry={parts.barrier} materials={materials.barrier} />
      <mesh geometry={parts.sides} receiveShadow>
        <meshLambertMaterial color="#34383a" side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={parts.redKerbs} receiveShadow>
        <meshLambertMaterial color="#b3343a" side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={parts.whiteKerbs} receiveShadow>
        <meshLambertMaterial color="#d4d4d8" side={THREE.DoubleSide} />
      </mesh>
      <Fading geometry={parts.walls} materials={materials.walls} />
      <Fading geometry={parts.seats} materials={materials.seats} />
      {pit && (
        <>
          <mesh geometry={pit.lane} material={laneMaterial} receiveShadow />
          <mesh geometry={pit.laneLines}>
            <meshBasicMaterial color="#a1a1aa" side={THREE.DoubleSide} />
          </mesh>
          <Fading geometry={pit.doors} materials={materials.doors} />
          <Fading geometry={pit.garages} materials={materials.garages} />
        </>
      )}
      {layout.buildings.length > 0 && (
        <Buildings layout={layout} land={parts.land} mask={parts.mask} lightRef={lightRef} />
      )}
      {materials.trees.map((material, index) => (
        <Trees
          key={material.uuid}
          trees={layout.trees}
          land={parts.land}
          material={material}
          castShadow={index === 0}
        />
      ))}
    </group>
  )
}
