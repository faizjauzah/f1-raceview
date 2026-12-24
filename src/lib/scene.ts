import type { RaceData, TrackPoint } from '@/types'

export type SceneTransform = {
  scale: number
  halfWidth: number
  /** Maps a feed position to the scene, with its height taken from the smoothed track surface. */
  point: (point: TrackPoint) => [number, number, number]
  /** The direction the race runs on the track nearest to a feed position. */
  direction: (point: TrackPoint) => Heading
}

/** A unit direction over the ground, as feed x and y (scene x and z). */
export type Heading = [x: number, y: number]

export const ELEVATION = 5
/** Height of the ground grid. */
export const GROUND_Y = -0.35
/** Gap between the ground and the lowest point of the track. */
const LIFT = 2
/** Standard deviation of the height smoothing, in feed units (0.1 m). */
const SMOOTHING = 150

/** Smooths height by distance, because the feed samples are unevenly spaced along the lap. */
export function smoothHeights(points: TrackPoint[]): number[] {
  const count = points.length
  const gaps = points.map(([x, y], index) => {
    const next = points[(index + 1) % count]
    return Math.hypot(next[0] - x, next[1] - y)
  })
  const at: number[] = []
  let length = 0
  for (const gap of gaps) {
    at.push(length)
    length += gap
  }
  return points.map((_, index) => {
    let sum = 0
    let total = 0
    for (let other = 0; other < count; other += 1) {
      const along = Math.abs(at[index] - at[other])
      const distance = Math.min(along, length - along) / SMOOTHING
      // Each sample counts for the track it covers, so bunched samples do not dominate.
      const covers = Math.max(1, gaps[other] + gaps[(other + count - 1) % count])
      const weight = covers * Math.exp(-0.5 * distance * distance)
      sum += weight * points[other][2]
      total += weight
    }
    return sum / total
  })
}

export function makeTransform(track: RaceData['track']): SceneTransform {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y] of track.points) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const width = maxX - minX
  const depth = maxY - minY
  const scale = 100 / Math.max(width, depth, 1)
  const centerX = (minX + maxX) / 2
  const centerY = (minY + maxY) / 2
  const heights = smoothHeights(track.points)
  const minZ = Math.min(...heights)

  const surface = ([x, y, z]: TrackPoint) => {
    let nearest = Infinity
    let height = heights[0]
    let along: Heading = [0, -1]
    for (let index = 0; index < track.points.length; index += 1) {
      const next = (index + 1) % track.points.length
      const [ax, ay, az] = track.points[index]
      const [bx, by, bz] = track.points[next]
      const dx = bx - ax
      const dy = by - ay
      const t = Math.max(
        0,
        Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)),
      )
      // Height counts too, so a car stays on its own level where Suzuka crosses itself.
      const distance = Math.hypot(
        x - ax - dx * t,
        y - ay - dy * t,
        (z - az - (bz - az) * t) * ELEVATION,
      )
      if (distance < nearest) {
        nearest = distance
        height = heights[index] + (heights[next] - heights[index]) * t
        const length = Math.hypot(dx, dy)
        if (length > 0) along = [dx / length, dy / length]
      }
    }
    return { height, along }
  }

  return {
    scale,
    halfWidth: Math.max(0.9, 110 * scale),
    point: (point) => [
      (point[0] - centerX) * scale,
      GROUND_Y + LIFT + (surface(point).height - minZ) * scale * ELEVATION,
      (point[1] - centerY) * scale,
    ],
    direction: (point) => surface(point).along,
  }
}

/** Vertical field of view of the camera, in degrees. */
export const CAMERA_FOV = 42
/** Canvas aspect from which the widest circuit fits; a narrower canvas needs more distance. */
const ORBIT_ASPECT = 1.45

/** Where the orbit view starts: about 15° above the ground, so the horizon shows. */
export function orbitPosition(aspect = ORBIT_ASPECT): [number, number, number] {
  const back = Math.max(1, ORBIT_ASPECT / aspect)
  return [0, 34 * back, 125 * back]
}

type ScenePoint = { x: number; y: number; z: number }

/** Finds where the track passes over itself, as point indices on the upper and lower road. */
export function findCrossover(points: ScenePoint[]): { upper: number; lower: number } | null {
  const side = (a: ScenePoint, b: ScenePoint, c: ScenePoint) =>
    Math.sign((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x))
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    // Crossings close together on the lap are noise in the recorded line, not a bridge.
    const apart = Math.ceil(points.length / 10)
    for (let j = i + apart; j < Math.min(points.length, i + points.length - apart); j += 1) {
      const c = points[j]
      const d = points[(j + 1) % points.length]
      if (side(a, b, c) === side(a, b, d) || side(c, d, a) === side(c, d, b)) continue
      return a.y > c.y ? { upper: i, lower: j } : { upper: j, lower: i }
    }
  }
  return null
}

/**
 * The direction from one feed position of a car to a later one. Keeps the last direction when the
 * car has not moved, or when the feed steps it backwards against the direction of the track.
 */
export function chaseHeading(
  from: { x: number; y: number },
  to: { x: number; y: number },
  track: Heading,
  last: Heading,
): Heading {
  const x = to.x - from.x
  const y = to.y - from.y
  const moved = Math.hypot(x, y)
  // Less than 1 m is a frozen position or a car standing still.
  if (moved < 10 || x * track[0] + y * track[1] < 0) return last
  return [x / moved, y / moved]
}
