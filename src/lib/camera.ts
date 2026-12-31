import type { ScenePoint } from './scene.ts'
import { CAMERA_FOV, overviewPosition } from './scene.ts'

export type CameraMode = 'free' | 'top' | 'follow'

/** Where the camera stands, as the ground point in the middle of the view and the way to it. */
export type Pose = {
  target: ScenePoint
  distance: number
  /** The compass direction the camera stands in, in radians; 0 is south of the target. */
  azimuth: number
  /** The angle from straight above the target, in radians. */
  polar: number
}

/** A place in the view: x and y run from -1 to 1, right and up. */
export type ViewPoint = { x: number; y: number }

/** The height of the track surface at a place; between parts of the track, a blend of them. */
export type Surface = (x: number, z: number) => number

export type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number }

/** Closest zoom, in scene units: about 40 m on the smallest circuit and 110 m on the largest. */
export const MIN_DISTANCE = 4
export const MAX_DISTANCE = 320
/** Straight down, but not exactly: there the view would have no compass direction. */
export const FLAT = 0.001
const MAX_POLAR = Math.PI / 2 - 0.02
/** How far past the outermost track the middle of the view can go. */
const MARGIN = 10
/** The height above the track surface that the camera keeps, and the least it has on the way. */
const CLEARANCE = 0.6
const LEAST_CLEARANCE = 0.2
/** Towards the horizon a pixel covers ever more ground; past this slope a drag stops speeding up. */
const MIN_SLOPE = 0.25
const TAN = Math.tan((CAMERA_FOV * Math.PI) / 360)

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const dot = (a: ScenePoint, b: ScenePoint) => a.x * b.x + a.y * b.y + a.z * b.z

/** The camera's own directions. Right stays level, so they hold when it looks straight down. */
function axes({ azimuth, polar }: Pose) {
  const [sin, cos] = [Math.sin(azimuth), Math.cos(azimuth)]
  const [out, height] = [Math.sin(polar), Math.cos(polar)]
  return {
    forward: { x: -out * sin, y: -height, z: -out * cos },
    right: { x: cos, y: 0, z: -sin },
    up: { x: -sin * height, y: out, z: -cos * height },
  }
}

export function eyeOf(pose: Pose): ScenePoint {
  const { forward } = axes(pose)
  return {
    x: pose.target.x - forward.x * pose.distance,
    y: pose.target.y - forward.y * pose.distance,
    z: pose.target.z - forward.z * pose.distance,
  }
}

/** The pose of a camera at one place that looks at another. */
export function poseBetween(eye: ScenePoint, target: ScenePoint): Pose {
  const x = eye.x - target.x
  const y = eye.y - target.y
  const z = eye.z - target.z
  const distance = Math.hypot(x, y, z) || 1
  return {
    target: { x: target.x, y: target.y, z: target.z },
    distance,
    azimuth: Math.atan2(x, z),
    polar: Math.acos(clamp(y / distance, -1, 1)),
  }
}

export function trackSurface(points: ScenePoint[]): Surface {
  return (x, z) => {
    let sum = 0
    let total = 0
    for (const point of points) {
      const weight = 1 / ((point.x - x) ** 2 + (point.z - z) ** 2 + 1) ** 2
      sum += weight * point.y
      total += weight
    }
    return sum / total
  }
}

export function trackBounds(points: ScenePoint[]): Bounds {
  const xs = points.map(({ x }) => x)
  const zs = points.map(({ z }) => z)
  return {
    minX: Math.min(...xs) - MARGIN,
    maxX: Math.max(...xs) + MARGIN,
    minZ: Math.min(...zs) - MARGIN,
    maxZ: Math.max(...zs) + MARGIN,
  }
}

/** The pose that shows the whole circuit, further back on a canvas too narrow for it. */
export function overviewPose(mode: 'free' | 'top', aspect: number): Pose {
  if (mode === 'top') {
    const distance = 178.5 * Math.max(1, 0.8 / aspect)
    return { target: { x: 0, y: 1.5, z: 0 }, distance, azimuth: 0, polar: FLAT }
  }
  const [x, y, z] = overviewPosition(aspect)
  return poseBetween({ x, y, z }, { x: 0, y: 2, z: 0 })
}

/** Where a scene point shows in the view, or null when it is behind the camera. */
export function project(pose: Pose, point: ScenePoint, aspect: number): ViewPoint | null {
  const eye = eyeOf(pose)
  const { forward, right, up } = axes(pose)
  const offset = { x: point.x - eye.x, y: point.y - eye.y, z: point.z - eye.z }
  const depth = dot(offset, forward)
  if (depth <= 0) return null
  return { x: dot(offset, right) / (depth * TAN * aspect), y: dot(offset, up) / (depth * TAN) }
}

function rayThrough(pose: Pose, { x, y }: ViewPoint, aspect: number): ScenePoint {
  const { forward, right, up } = axes(pose)
  const across = x * TAN * aspect
  const above = y * TAN
  const ray = {
    x: forward.x + right.x * across + up.x * above,
    y: forward.y + right.y * across + up.y * above,
    z: forward.z + right.z * across + up.z * above,
  }
  const length = Math.hypot(ray.x, ray.y, ray.z)
  return { x: ray.x / length, y: ray.y / length, z: ray.z / length }
}

/** The ground under a place in the view, or null when the sky is there. */
export function pickGround(
  pose: Pose,
  at: ViewPoint,
  aspect: number,
  surface: Surface,
): ScenePoint | null {
  const eye = eyeOf(pose)
  const ray = rayThrough(pose, at, aspect)
  const along = (reach: number) => ({
    x: eye.x + ray.x * reach,
    y: eye.y + ray.y * reach,
    z: eye.z + ray.z * reach,
  })
  const above = (reach: number) => {
    const point = along(reach)
    return point.y > surface(point.x, point.z)
  }
  // Steps grow with distance, then the last one is halved until it meets the ground.
  let near = 0
  let far = pose.distance / 20
  while (above(far)) {
    near = far
    far *= 1.08
    if (far > MAX_DISTANCE * 2) return null
  }
  for (let step = 0; step < 12; step += 1) {
    const middle = (near + far) / 2
    if (above(middle)) near = middle
    else far = middle
  }
  return along(far)
}

/** Moves the middle of the view near the circuit, up and down with the ground. */
export function moveBy(
  pose: Pose,
  step: { x: number; z: number },
  bounds: Bounds,
  surface: Surface,
): Pose {
  const { target } = pose
  const x = clamp(target.x + step.x, bounds.minX, bounds.maxX)
  const z = clamp(target.z + step.z, bounds.minZ, bounds.maxZ)
  const y = target.y + surface(x, z) - surface(target.x, target.z)
  return { ...pose, target: { x, y, z } }
}

/** Changes the distance by a factor, and keeps the anchor at the same place in the view. */
export function zoomAbout(
  pose: Pose,
  anchor: ScenePoint | null,
  factor: number,
  bounds: Bounds,
  surface: Surface,
): Pose {
  // The distance can be a little past a limit already; a zoom then never goes the other way.
  const distance =
    factor < 1
      ? Math.min(pose.distance, Math.max(MIN_DISTANCE, pose.distance * factor))
      : Math.max(pose.distance, Math.min(MAX_DISTANCE, pose.distance * factor))
  const share = distance / pose.distance
  const centre = anchor ?? pose.target
  const scale = (from: number, to: number) => from + (to - from) * share
  const zoomed = {
    ...pose,
    distance,
    target: {
      x: scale(centre.x, pose.target.x),
      y: scale(centre.y, pose.target.y),
      z: scale(centre.z, pose.target.z),
    },
  }
  return moveBy(aimAtGround(zoomed, surface), { x: 0, z: 0 }, bounds, surface)
}

/** Puts the target on the ground in the middle of the view. The camera itself stays in place. */
function aimAtGround(pose: Pose, surface: Surface): Pose {
  const eye = eyeOf(pose)
  if (eye.y <= surface(eye.x, eye.z)) return pose
  const target = pickGround(pose, { x: 0, y: 0 }, 1, surface)
  if (!target) return pose
  const distance = Math.hypot(eye.x - target.x, eye.y - target.y, eye.z - target.z)
  return { ...pose, target, distance }
}

/** How far the ground moves when a place in the view is dragged by a small step. */
export function dragGround(
  pose: Pose,
  at: ViewPoint,
  step: ViewPoint,
  aspect: number,
  surface: Surface,
): { x: number; z: number } {
  const { forward, right, up } = axes(pose)
  const ray = rayThrough(pose, at, aspect)
  const eye = eyeOf(pose)
  const ground = pickGround(pose, at, aspect, surface)
  const reach = ground
    ? dot({ x: ground.x - eye.x, y: ground.y - eye.y, z: ground.z - eye.z }, forward)
    : Infinity
  const depth = Math.min(reach, pose.distance * 1.5)
  const across = step.x * TAN * aspect * depth
  const above = step.y * TAN * depth
  // The step in the plane of the view, followed down the line of sight to the ground.
  const slide = (up.y * above) / Math.min(ray.y, -MIN_SLOPE)
  return {
    x: right.x * across + up.x * above - ray.x * slide,
    z: right.z * across + up.z * above - ray.z * slide,
  }
}

/**
 * Turns and tilts the view. Where a hill is in the way the tilt stays changed, because a view that
 * tilts back behind every hill sways while it turns.
 */
export function turnBy(pose: Pose, azimuth: number, polar: number, surface: Surface): Pose {
  const turned = {
    ...pose,
    azimuth: pose.azimuth + azimuth,
    polar: clamp(pose.polar + polar, FLAT, MAX_POLAR),
  }
  return clearGround(turned, surface)
}

/** Turns the view until north is up, around the middle of the view. */
export function faceNorth(pose: Pose, surface: Surface): Pose {
  return clearGround({ ...pose, azimuth: 0 }, surface)
}

/** Tilts the view down where the camera would be under the ground, or in a hill. */
export function clearGround(pose: Pose, surface: Surface, clearance = CLEARANCE): Pose {
  let clear = pose
  // Tilting also moves the camera, over ground of another height.
  for (let step = 0; step < 4; step += 1) {
    const eye = eyeOf(clear)
    const floor = surface(eye.x, eye.z) + clearance
    if (eye.y >= floor) break
    const rise = clamp((floor - clear.target.y) / clear.distance, -1, 1)
    clear = { ...clear, polar: Math.max(FLAT, Math.acos(rise)) }
  }
  return clear
}

/**
 * Part of the way from one pose to another, turning the short way round. Place and distance move
 * in step, so a zoom keeps its anchor in place on the way too. The angles can take their own share.
 */
export function between(from: Pose, to: Pose, share: number, turned = share): Pose {
  const mix = (a: number, b: number, part = share) => a + (b - a) * part
  const turns = Math.round((to.azimuth - from.azimuth) / (Math.PI * 2)) * Math.PI * 2
  return {
    target: {
      x: mix(from.target.x, to.target.x),
      y: mix(from.target.y, to.target.y),
      z: mix(from.target.z, to.target.z),
    },
    distance: mix(from.distance, to.distance),
    azimuth: mix(from.azimuth + turns, to.azimuth, turned),
    polar: mix(from.polar, to.polar, turned),
  }
}

/**
 * One frame of the way to a goal. A goal in a hill tilts the view gradually; the camera itself is
 * only held back where it would touch the ground first.
 */
export function approach(
  pose: Pose,
  goal: Pose,
  share: number,
  turned: number,
  surface: Surface,
): Pose {
  const next = between(pose, clearGround(goal, surface), share, turned)
  return clearGround(next, surface, LEAST_CLEARANCE)
}

/** Metres of track to show around a turn, so its entry and exit are in view. */
const TURN_METRES = 260

/** How far away the camera stands to show a whole turn. The scale is scene units per 0.1 m. */
export function turnDistance(scale: number, aspect: number): number {
  const across = TURN_METRES * 10 * scale
  return Math.max(10, across / (2 * TAN * Math.min(1, aspect)))
}
