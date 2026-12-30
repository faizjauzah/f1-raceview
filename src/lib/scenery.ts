import type { SceneryData } from '../types.ts'
import type { findCrossover, ScenePoint, SceneTransform } from './scene.ts'
import { BRIDGE_REACH } from './scene.ts'

/** A place on the ground. */
export type Place = { x: number; z: number }

/** Gap between the road and the ground under it, so the two surfaces never touch. */
const GROUND_GAP = 0.12
/** Distance from the track, in scene units, where the land is halfway down to its lowest level. */
const LAND_FALL = 14
/** The colour of the land where nothing else is on it. */
export const GRASS = '#485745'
/** Half the size of the finely modelled land around the circuit. */
export const LAND_SIZE = 62

/** Grid lines of the land: 1 unit apart around the circuit, then ever further to the horizon. */
const LAND_LINES = (() => {
  const lines = Array.from({ length: LAND_SIZE * 2 + 1 }, (_, index) => index - LAND_SIZE)
  for (let at = LAND_SIZE, step = 2; at < 300; step *= 1.5) {
    at += step
    lines.push(at)
    lines.unshift(-at)
  }
  return lines
})()

export type Land = {
  /** The x and z of the grid lines. */
  lines: number[]
  /** The height at every crossing, row by row along z. */
  heights: number[]
  /** The height of the drawn surface at a place around the circuit. */
  height: (x: number, z: number) => number
}

/** Points of the track that lie on the ground: all but the upper road of a bridge. */
function onGround(
  points: ScenePoint[],
  halfWidth: number,
  crossover: ReturnType<typeof findCrossover>,
): boolean[] {
  const lower = crossover && points[crossover.lower]
  return points.map((point, index) => {
    if (!crossover || !lower) return true
    const steps = Math.abs(index - crossover.upper)
    const near = Math.min(steps, points.length - steps) <= BRIDGE_REACH
    return !near || Math.hypot(point.x - lower.x, point.z - lower.z) > halfWidth * 2.5
  })
}

/**
 * The land around the track. It has the height of the track nearby and falls away further out, so
 * that it hides as little of the circuit as it can. An estimate: the race data has no terrain.
 */
export function makeLand(
  points: ScenePoint[],
  halfWidth: number,
  crossover: ReturnType<typeof findCrossover>,
  lane: PitLane | null = null,
): Land {
  const grounded = onGround(points, halfWidth, crossover)
  const base = points.filter((_, index) => grounded[index])
  const lowest = Math.min(...points.map(({ y }) => y))
  const step = Math.hypot(points[1].x - points[0].x, points[1].z - points[0].z) || 1
  // The weight that a straight track has together at that distance.
  const fall = Math.PI / 2 / step / LAND_FALL ** 3
  const size = LAND_LINES.length
  const heights = LAND_LINES.flatMap((z) =>
    LAND_LINES.map((x) => {
      let sum = fall * lowest
      let total = fall
      for (const point of base) {
        const squared = (point.x - x) ** 2 + (point.z - z) ** 2
        const weight = 1 / (squared * squared + 1e-6)
        sum += weight * point.y
        total += weight
      }
      return sum / total - GROUND_GAP
    }),
  )

  /** The three crossings around a place, and how much each one counts. */
  const triangle = (x: number, z: number) => {
    const first = (size - 1) / 2 - LAND_SIZE
    const cell = (at: number) =>
      Math.max(0, Math.min(LAND_SIZE * 2 - 1, Math.floor(at + LAND_SIZE)))
    const [column, row] = [cell(x), cell(z)]
    const u = Math.max(0, Math.min(1, x + LAND_SIZE - column))
    const v = Math.max(0, Math.min(1, z + LAND_SIZE - row))
    const corner = (row + first) * size + column + first
    return u + v < 1
      ? [[corner, 1 - u - v], [corner + 1, u], [corner + size, v]]
      : [[corner + size + 1, u + v - 1], [corner + size, 1 - u], [corner + 1, 1 - v]]
  }
  const height = (x: number, z: number) =>
    triangle(x, z).reduce((sum, [index, share]) => sum + heights[index] * share, 0)

  // The grid is coarse, so cut it down wherever it would still come through the road.
  const cut = (point: ScenePoint, across: Place, wide: number) => {
    for (const offset of [-1.05, -0.5, 0, 0.5, 1.05]) {
      const x = point.x + across.x * offset * wide
      const z = point.z + across.z * offset * wide
      const excess = height(x, z) - (point.y - GROUND_GAP / 2)
      if (excess > 0) for (const [corner] of triangle(x, z)) heights[corner] -= excess
    }
  }
  points.forEach((point, index) => {
    if (grounded[index]) cut(point, acrossTrack(points, index), halfWidth)
  })
  lane?.drawn.forEach((point, index) => {
    // Its points are about as far apart as the grid lines, so cut between them too.
    const next = lane.drawn[index + 1] ?? point
    for (const part of [0, 0.25, 0.5, 0.75]) {
      const between = {
        x: point.x + (next.x - point.x) * part,
        y: point.y + (next.y - point.y) * part - LANE_DROP,
        z: point.z + (next.z - point.z) * part,
      }
      cut(between, acrossTrack(lane.drawn, index, false), halfWidth * LANE_WIDTH)
    }
  })
  return { lines: LAND_LINES, heights, height }
}

/** Where the road stands well above the land beside it, on side 1 and side -1. */
export function roadSides(
  { points, halfWidth, normals }: Layout,
  land: Land,
  crossover: ReturnType<typeof findCrossover>,
): [ScenePoint, ScenePoint][] {
  const grounded = onGround(points, halfWidth, crossover)
  return [1, -1].flatMap((side) => {
    const edge = points.map((point, index) => ({
      x: point.x + normals[index].x * side * halfWidth,
      y: point.y,
      z: point.z + normals[index].z * side * halfWidth,
    }))
    return edge.flatMap((from, index): [ScenePoint, ScenePoint][] => {
      const next = (index + 1) % edge.length
      const high = from.y - land.height(from.x, from.z) > 0.25
      return high && grounded[index] && grounded[next] ? [[from, edge[next]]] : []
    })
  })
}

/** Feed units (0.1 m) from the centre line to the edge of a real track. */
const REAL_HALF_WIDTH = 75
/** The pit lane's half width, in half widths of the drawn track. */
export const LANE_WIDTH = 0.35
/** The pit lane lies this far under the road, which covers it where the two join. */
export const LANE_DROP = 0.04
/** The garages: their distance from the pit lane, and how deep they are, in scene units. */
export const GARAGE_GAP = 0.12
export const GARAGE_DEPTH = 0.8
/** Added to every building, so that a low one still stands out beside the barriers and trees. */
const BUILDING_BASE = 0.3

/** How the scenery fits around the drawn track, which is wider than the real one. */
export type Layout = {
  points: ScenePoint[]
  halfWidth: number
  /** The direction across the track at each point. Side 1 is along it, side -1 against it. */
  normals: Place[]
  /** How far the barrier is from the centre line at each point, on side 1 and side -1. */
  barrier: [number[], number[]]
  /** Corners, as runs of points: where they start and end, and the side they turn to. */
  corners: { start: number; end: number; inside: 1 | -1 }[]
  /** Points in a corner whose outside has paved runoff, by side. */
  runoff: [boolean[], boolean[]]
  gravel: Place[][]
  stands: (Place & { rise: number })[][]
  /** With heights in scene units. */
  buildings: { height: number; outline: Place[] }[]
  trees: Place[]
  lane: PitLane | null
}

type BarrierPoint = ScenePoint & { close: boolean }

export type PitLane = {
  /** Where the cars drive, and where the lane is drawn, point for point. */
  real: ScenePoint[]
  drawn: ScenePoint[]
  /** The first and last point with a pit box. */
  boxes: [number, number]
  /** The side of the drawn lane the garages are on, along its own direction. */
  garageSide: 1 | -1
}

const at = <T,>(items: T[], index: number) =>
  items[((index % items.length) + items.length) % items.length]

export function acrossTrack(points: ScenePoint[], index: number, closed = true): Place {
  const last = points.length - 1
  const before = closed ? at(points, index - 1) : points[Math.max(0, index - 1)]
  const after = closed ? at(points, index + 1) : points[Math.min(last, index + 1)]
  const along = Math.hypot(after.x - before.x, after.z - before.z) || 1
  return { x: -(after.z - before.z) / along, z: (after.x - before.x) / along }
}

/** Places along an outline, at most 0.4 units apart. */
function alongOutline(outline: Place[]): Place[] {
  return outline.flatMap((corner, index) => {
    const next = at(outline, index + 1)
    const steps = Math.ceil(Math.hypot(next.x - corner.x, next.z - corner.z) / 0.4) || 1
    return Array.from({ length: steps }, (_, step) => ({
      x: corner.x + ((next.x - corner.x) * step) / steps,
      z: corner.z + ((next.z - corner.z) * step) / steps,
    }))
  })
}

/** Whether a place is inside an outline. */
function isInside(outline: Place[], { x, z }: Place) {
  let inside = false
  outline.forEach((a, index) => {
    const b = at(outline, index + 1)
    if (a.z > z !== b.z > z && x < a.x + ((z - a.z) * (b.x - a.x)) / (b.z - a.z)) inside = !inside
  })
  return inside
}

export function nearestPoint(points: Place[], x: number, z: number) {
  let index = 0
  let squared = Infinity
  for (let other = 0; other < points.length; other += 1) {
    const distance = (points[other].x - x) ** 2 + (points[other].z - z) ** 2
    if (distance < squared) {
      squared = distance
      index = other
    }
  }
  return { index, distance: Math.sqrt(squared) }
}

/** The nearest point of the track that is about as high as a place. */
function levelPoint(points: ScenePoint[], { x, y, z }: ScenePoint) {
  let index = 0
  let closest = Infinity
  points.forEach((point, other) => {
    const distance = Math.hypot(point.x - x, point.y - y, point.z - z)
    if (distance < closest) {
      closest = distance
      index = other
    }
  })
  return index
}

/** Finds the corners: where the track turns tighter than a radius of about 130 m. */
function findCorners(points: ScenePoint[], normals: Place[], metre: number): Layout['corners'] {
  const count = points.length
  let length = 0
  points.forEach((point, index) => {
    const next = at(points, index + 1)
    length += Math.hypot(next.x - point.x, next.z - point.z)
  })
  const step = length / count
  const reach = Math.max(1, Math.round((20 * metre) / step))
  const turning = points.map((_, index) => {
    const from = at(normals, index - reach)
    const to = at(normals, index + reach)
    const angle = Math.atan2(from.x * to.z - from.z * to.x, from.x * to.x + from.z * to.z)
    const tight = Math.abs(angle) / (2 * reach * step) > 1 / (130 * metre)
    return tight ? Math.sign(angle) : 0
  })
  const corners: Layout['corners'] = []
  // Start on a straight, so no corner is split over the start of the lap.
  const first = Math.max(0, turning.indexOf(0))
  for (let offset = 0; offset < count; ) {
    const side = at(turning, first + offset)
    let run = 1
    while (offset + run < count && at(turning, first + offset + run) === side) run += 1
    if (side !== 0 && run * step > 15 * metre) {
      corners.push({
        start: first + offset,
        end: first + offset + run - 1,
        inside: side > 0 ? 1 : -1,
      })
    }
    offset += run
  }
  return corners
}

/** The pit lane, moved out until it clears the drawn track. Its two ends join the road. */
function layPitLane(
  pit: NonNullable<SceneryData['pit']>,
  points: ScenePoint[],
  normals: Place[],
  transform: SceneTransform,
): PitLane {
  const { halfWidth, scale } = transform
  const real = pit.lane.map((place) => {
    // With its height, so that it stays level with its own part of the track where another is near.
    const [sceneX, sceneY, sceneZ] = transform.point(place)
    return { x: sceneX, y: sceneY, z: sceneZ }
  })
  const [first, last] = pit.boxes
  const beside = real.map((point) => {
    const index = levelPoint(points, point)
    const { x, z } = points[index]
    return { index, across: (point.x - x) * normals[index].x + (point.z - z) * normals[index].z }
  })
  // One side for the whole lane, taken at the boxes: near its ends the lane is on the road itself.
  const side =
    beside.slice(first, last + 1).reduce((sum, { across }) => sum + across, 0) > 0 ? 1 : -1
  const join = Math.min(12, first)
  // Garages on the inside need their own room between the road and the lane.
  const garages = pit.inner ? GARAGE_GAP + GARAGE_DEPTH + 0.1 : 0
  const shifts = beside.map(({ across }) =>
    Math.max(
      halfWidth - REAL_HALF_WIDTH * scale,
      halfWidth * (1.1 + LANE_WIDTH) + garages - Math.max(0, across * side),
    ),
  )
  const moved = real.map((point, index) => {
    let shift = 0
    for (let near = -5; near <= 5; near += 1) {
      shift += shifts[Math.max(0, Math.min(shifts.length - 1, index + near))] / 11
    }
    // Smooth, but never less than this place itself needs.
    shift = Math.max(shift, shifts[index])
    const end = Math.min(1, Math.min(index, real.length - 1 - index) / join)
    const normal = normals[beside[index].index]
    const out = side * shift * end * end * (3 - 2 * end)
    return { x: point.x + normal.x * out, y: point.y, z: point.z + normal.z * out }
  })
  // Rounds off kinks. The window shrinks at both ends, so they stay on the recorded line.
  const drawn = moved.map((_, index) => {
    const reach = Math.min(3, index, moved.length - 1 - index)
    const near = moved.slice(index - reach, index + reach + 1)
    const mean = (axis: 'x' | 'y' | 'z') =>
      near.reduce((sum, point) => sum + point[axis], 0) / near.length
    return { x: mean('x'), y: mean('y'), z: mean('z') }
  })
  // The garages are on the far side from the track, unless they are on the inside.
  const middle = Math.round((first + last) / 2)
  const across = acrossTrack(drawn, middle, false)
  const out = normals[beside[middle].index]
  const garageSide = (across.x * out.x + across.z * out.z) * side * (pit.inner ? -1 : 1) > 0 ? 1 : -1
  return { real, drawn, boxes: pit.boxes, garageSide }
}

/** How far to move a car in the pits, so that it drives in the drawn pit lane. */
export function pitShift({ real, drawn }: PitLane, x: number, z: number): Place {
  const { index } = nearestPoint(real, x, z)
  // A position far from the lane is wrong in the feed, or on the track: leave it where it is.
  let best = { distance: 1.5, x: 0, z: 0 }
  for (const from of [index - 1, index]) {
    const [a, b] = [real[from], real[from + 1]]
    if (!a || !b) continue
    const dx = b.x - a.x
    const dz = b.z - a.z
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
    const distance = Math.hypot(a.x + dx * t - x, a.z + dz * t - z)
    if (distance >= best.distance) continue
    const shift = (axis: 'x' | 'z') =>
      (drawn[from][axis] - a[axis]) * (1 - t) + (drawn[from + 1][axis] - b[axis]) * t
    best = { distance, x: shift('x'), z: shift('z') }
  }
  return { x: best.x, z: best.z }
}

/** Places everything around the drawn track, in scene units. */
export function layScenery(
  data: SceneryData,
  points: ScenePoint[],
  transform: SceneTransform,
): Layout {
  const { halfWidth, scale } = transform
  const metre = 10 * scale
  const count = points.length
  const extra = halfWidth - REAL_HALF_WIDTH * scale
  const normals = points.map((_, index) => acrossTrack(points, index))
  const corners = findCorners(points, normals, metre)
  const lane = data.pit && layPitLane(data.pit, points, normals, transform)

  const beside = ({ x, z }: Place) => {
    const { index, distance } = nearestPoint(points, x, z)
    const point = points[index]
    const across = (x - point.x) * normals[index].x + (z - point.z) * normals[index].z
    return { index, distance, side: across > 0 ? 0 : 1, dx: x - point.x, dz: z - point.z }
  }
  const place = ([x, y]: readonly number[]): Place => {
    const [sceneX, , sceneZ] = transform.point([x, y, 0])
    return { x: sceneX, z: sceneZ }
  }
  // Everything beside a real track moves out by what the drawn track is wider.
  const moveOut = (from: Place): Place => {
    const { distance, dx, dz } = beside(from)
    return { x: from.x + (dx / (distance || 1)) * extra, z: from.z + (dz / (distance || 1)) * extra }
  }
  const clearOfLane = ({ x, z }: Place, space: number) =>
    !lane || nearestPoint(lane.drawn, x, z).distance > space

  const gravel = data.gravel.map((ring) => ring.map((corner) => moveOut(place(corner))))

  const stands: Layout['stands'] = []
  const standLimit = [0, 1].map(() => new Array<number>(count).fill(Infinity))
  for (const ring of data.stands) {
    const corners = ring.map((corner) => ({ ...place(corner), rise: corner[2] }))
    // A grandstand keeps its shape, so it moves as a whole, away from the track it faces.
    const front = corners
      .map(beside)
      .reduce((closest, corner) => (corner.distance < closest.distance ? corner : closest))
    const least = halfWidth * 1.35 - front.distance
    const shift = Math.max(extra, least) / (front.distance || 1)
    const moved = corners.map((corner) => ({
      ...corner,
      x: corner.x + front.dx * shift,
      z: corner.z + front.dz * shift,
    }))
    const edge = alongOutline(moved)
    const edges = edge.map(beside)
    // No room: it would stand on another part of the track, or in the pits.
    if (edges.some(({ distance }) => distance < halfWidth * 1.2)) continue
    if (edge.some((corner) => !clearOfLane(corner, halfWidth * 0.8))) continue
    stands.push(moved)
    for (const { index, side, distance } of edges) {
      for (let near = -3; near <= 3; near += 1) {
        const key = (index + near + count) % count
        standLimit[side][key] = Math.min(standLimit[side][key], distance - 0.15)
      }
    }
  }

  const base = halfWidth * (data.street ? 1.12 : 1.35)
  const wanted = [0, 1].map(() => new Array<number>(count).fill(base))
  const trap = [0, 1].map(() => new Array<boolean>(count).fill(false))
  for (const ring of gravel) {
    for (const corner of ring) {
      const { index, side, distance } = beside(corner)
      if (distance > halfWidth + 70 * metre) continue
      for (let near = -2; near <= 2; near += 1) {
        const key = (index + near + count) % count
        wanted[side][key] = Math.max(wanted[side][key], distance + 0.15)
        trap[side][key] = true
      }
    }
  }
  const runoff = [0, 1].map(() => new Array<boolean>(count).fill(false))
  if (!data.street) {
    for (const { start, end, inside } of corners) {
      const side = inside > 0 ? 1 : 0
      for (let index = start; index <= end + Math.round((end - start) / 3); index += 1) {
        const key = index % count
        if (trap[side][key]) continue
        runoff[side][key] = true
        wanted[side][key] = Math.max(wanted[side][key], halfWidth + 18 * metre)
      }
    }
  }
  // Beside the pit lane the barrier is the pit wall, close to the road.
  if (lane) {
    for (const point of lane.drawn) {
      const { index, side, distance } = beside(point)
      if (distance > halfWidth * 2.5 || distance < halfWidth * 1.3) continue
      for (let near = -3; near <= 3; near += 1) {
        const key = (index + near + count) % count
        standLimit[side][key] = Math.min(standLimit[side][key], halfWidth * 1.06)
        runoff[side][key] = false
      }
    }
  }
  const barrier = wanted.map((reach, side) =>
    reach.map((_, index) => {
      let sum = 0
      for (let near = -6; near <= 6; near += 1) sum += at(reach, index + near)
      // Smooth, but never in front of the gravel, and always in front of a grandstand.
      const smooth = trap[side][index] ? Math.max(reach[index], sum / 13) : sum / 13
      return Math.max(halfWidth * 1.05, Math.min(smooth, standLimit[side][index]))
    }),
  )

  const buildings: Layout['buildings'] = []
  for (const { height, outline } of data.buildings) {
    const corners = outline.map(place)
    // Like a grandstand it keeps its shape, and moves out until it is behind the barrier.
    const front = alongOutline(corners)
      .map(beside)
      .reduce((closest, edge) => (edge.distance < closest.distance ? edge : closest))
    const least = barrier[front.side][front.index] + 0.15 - front.distance
    const shift = Math.max(extra, least) / (front.distance || 1)
    const moved = corners.map(({ x, z }) => ({ x: x + front.dx * shift, z: z + front.dz * shift }))
    // No room: it would stand on another part of the track, or in the pits.
    const blocks = alongOutline(moved).some(
      (edge) =>
        beside(edge).distance < halfWidth * 1.1 ||
        !clearOfLane(edge, halfWidth * LANE_WIDTH + GARAGE_GAP + GARAGE_DEPTH),
    )
    if (!blocks) buildings.push({ height: BUILDING_BASE + height * metre, outline: moved })
  }

  const trees = data.trees
    .map((tree) => moveOut(place(tree)))
    .filter((tree) => {
      const { index, side, distance } = beside(tree)
      return (
        distance > barrier[side][index] + 0.35 &&
        clearOfLane(tree, halfWidth * 1.3) &&
        // They are clear of each other on the map, but the two do not move out equally far.
        !buildings.some(({ outline }) => isInside(outline, tree))
      )
    })

  return {
    points,
    halfWidth,
    normals,
    barrier: barrier as Layout['barrier'],
    corners,
    runoff: runoff as Layout['runoff'],
    gravel,
    stands,
    buildings,
    trees,
    lane,
  }
}

/**
 * The barrier in pieces, left out where another part of the lap or the pit lane is in the way. Each
 * end has the height of the road beside it, and whether the barrier is right next to that road.
 */
export function barrierPieces({
  points,
  halfWidth,
  normals,
  barrier,
  lane,
}: Layout): [BarrierPoint, BarrierPoint][] {
  const pieces: [BarrierPoint, BarrierPoint][] = []
  for (const side of [0, 1]) {
    const line = points.map((point, index) => {
      const reach = barrier[side][index]
      const out = side === 0 ? reach : -reach
      const x = point.x + normals[index].x * out
      const z = point.z + normals[index].z * out
      const clear = nearestPoint(points, x, z).distance > Math.min(reach, halfWidth * 1.35) * 0.97
      const open = !lane || nearestPoint(lane.drawn, x, z).distance > halfWidth * (LANE_WIDTH + 0.02)
      return clear && open ? { x, y: point.y, z, close: reach < halfWidth * 1.45 } : null
    })
    line.forEach((from, index) => {
      const to = at(line, index + 1)
      if (from && to) pieces.push([from, to])
    })
  }
  return pieces
}

/** Where kerbs go: inside each corner, and outside its exit. Approximate, like the barrier. */
export function kerbRuns({ points, corners, normals, halfWidth }: Layout) {
  const count = points.length
  // Next to another part of the lap there is no room for a kerb.
  const hasRoom = (index: number, side: number) => {
    const out = side * halfWidth * 1.16
    const x = points[index].x + normals[index].x * out
    const z = points[index].z + normals[index].z * out
    return nearestPoint(points, x, z).distance > halfWidth * 1.02
  }
  return corners.flatMap(({ start, end, inside }) => {
    const length = end - start
    const exit = Math.max(4, Math.min(12, Math.round(length / 2)))
    return [
      { start: start + Math.round(length * 0.15), end: end - Math.round(length * 0.1), side: inside },
      { start: end - 2, end: end + exit, side: -inside as 1 | -1 },
    ].map(({ start: from, end: to, side }) => ({
      side,
      steps: Array.from({ length: to - from + 1 }, (_, step) => (from + step + count) % count).filter(
        (index) => hasRoom(index, side),
      ),
    }))
  })
}
