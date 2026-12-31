import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  approach,
  between,
  clearGround,
  dragGround,
  eyeOf,
  faceNorth,
  FLAT,
  MAX_DISTANCE,
  MIN_DISTANCE,
  moveBy,
  overviewPose,
  pickGround,
  poseBetween,
  project,
  trackBounds,
  trackSurface,
  turnBy,
  turnDistance,
  zoomAbout,
} from '../../src/lib/camera.ts'
import type { Pose } from '../../src/lib/camera.ts'
import { makeTransform } from '../../src/lib/scene.ts'
import type { RaceData } from '../../src/types.ts'

const circuit = (file: string) => {
  const track: RaceData['track'] = JSON.parse(readFileSync(`public/data/${file}`, 'utf8')).track
  const transform = makeTransform(track)
  const place = (point: [number, number, number]) => {
    const [x, y, z] = transform.point(point)
    return { x, y, z }
  }
  const points = track.points.map(place)
  return {
    points,
    corners: track.corners.map(({ x, y, z }) => place([x, y, z])),
    scale: transform.scale,
    surface: trackSurface(points),
    bounds: trackBounds(points),
  }
}

const level = () => 0
const wide = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 }
const tilted: Pose = { target: { x: 4, y: 0, z: -7 }, distance: 60, azimuth: 0.7, polar: 1 }

const near = (a: number, b: number, within: number, what: string) =>
  assert.ok(Math.abs(a - b) <= within, `${what}: ${a} is not within ${within} of ${b}`)

test('the ground picked under a place in the view shows at that place', () => {
  for (const at of [{ x: 0, y: 0 }, { x: 0.6, y: -0.5 }, { x: -0.8, y: 0.4 }]) {
    const ground = pickGround(tilted, at, 1.5, level)!
    near(ground.y, 0, 0.01, 'height')
    const back = project(tilted, ground, 1.5)!
    near(back.x, at.x, 0.001, 'x')
    near(back.y, at.y, 0.001, 'y')
  }
  assert.equal(pickGround({ ...tilted, polar: 1.5 }, { x: 0, y: 0.9 }, 1.5, level), null)
})

test('a zoom keeps the ground under the cursor in place, on the way too', () => {
  const at = { x: 0.5, y: -0.3 }
  const anchor = pickGround(tilted, at, 1.5, level)
  const goal = zoomAbout(tilted, anchor, 0.3, wide, level)
  near(goal.distance, 18, 0.01, 'distance')
  for (const share of [0.25, 0.5, 1]) {
    const shown = project(between(tilted, goal, share), anchor!, 1.5)!
    near(shown.x, at.x, 0.001, 'x')
    near(shown.y, at.y, 0.001, 'y')
  }
})

test('scrolling in on any turn from the overview ends at that turn', () => {
  for (const file of ['spa-francorchamps-2025.json', 'monte-carlo-2025.json', 'suzuka-2025.json']) {
    const { corners, surface, bounds } = circuit(file)
    for (const mode of ['free', 'top'] as const) {
      for (const corner of corners) {
        let pose = overviewPose(mode, 1.5)
        const at = project(pose, corner, 1.5)!
        // The cursor stays where the turn is in the overview, as a viewer's would.
        for (let step = 0; step < 60; step += 1) {
          pose = zoomAbout(pose, pickGround(pose, at, 1.5, surface), 0.9, bounds, surface)
        }
        // The middle of the view follows the ground, so on a slope it can end a little closer.
        near(pose.distance, MIN_DISTANCE, 1.5, 'distance')
        const shown = project(pose, corner, 1.5)!
        near(shown.x, at.x, 0.02, `${file} x`)
        near(shown.y, at.y, 0.02, `${file} y`)
        near(pose.target.y, surface(pose.target.x, pose.target.z), 1, 'height above the ground')
      }
    }
  }
})

test('a drag moves the ground along with the hand', () => {
  const from = { x: 0.1, y: -0.4 }
  const grabbed = pickGround(tilted, from, 1.5, level)!
  let pose = tilted
  let at = from
  const step = { x: 0.01, y: 0.005 }
  for (let count = 0; count < 40; count += 1) {
    const ground = dragGround(pose, at, step, 1.5, level)
    pose = moveBy(pose, { x: -ground.x, z: -ground.z }, wide, level)
    at = { x: at.x + step.x, y: at.y + step.y }
  }
  const shown = project(pose, grabbed, 1.5)!
  near(shown.x, at.x, 0.03, 'x')
  near(shown.y, at.y, 0.03, 'y')
  assert.equal(pose.distance, tilted.distance)
  assert.equal(pose.polar, tilted.polar)
})

test('a drag near the horizon stays under control', () => {
  const pose = overviewPose('free', 1.5)
  for (const y of [0.4, 0.6, 0.95]) {
    const ground = dragGround(pose, { x: 0, y }, { x: 0, y: 0.01 }, 1.5, level)
    assert.ok(Math.hypot(ground.x, ground.z) < 5, `moves ${Math.hypot(ground.x, ground.z)}`)
  }
})

test('the view cannot leave the circuit, zoom without end, or turn upside down', () => {
  const { surface, bounds } = circuit('monza-2025.json')
  const pose = overviewPose('free', 1.5)
  const moved = moveBy(pose, { x: 1e4, z: -1e4 }, bounds, surface)
  assert.deepEqual([moved.target.x, moved.target.z], [bounds.maxX, bounds.minZ])
  const zoomed = (factor: number) => {
    let last = pose
    for (let step = 0; step < 90; step += 1) last = zoomAbout(last, null, factor, bounds, surface)
    return last.distance
  }
  near(zoomed(0.9), MIN_DISTANCE, 1, 'closest')
  near(zoomed(1.1), MAX_DISTANCE, 30, 'furthest')
  assert.equal(turnBy(pose, 0, -9, surface).polar, FLAT)
  assert.ok(turnBy(pose, 0, 9, surface).polar < Math.PI / 2)
})

test('the camera stays above the track around every turn of every circuit', () => {
  for (const file of readdirSync('public/data').filter((name) => /2025\.json$/.test(name))) {
    const { corners, surface } = circuit(file)
    for (const target of corners) {
      for (let azimuth = 0; azimuth < 6; azimuth += 1) {
        const eye = eyeOf(clearGround({ target, distance: 12, azimuth, polar: 1.55 }, surface))
        const height = eye.y - surface(eye.x, eye.z)
        assert.ok(height > 0.3, `${file}: ${height} above the track`)
      }
    }
  }
})

test('turning level around any turn does not make the view sway or jump', () => {
  for (const file of ['spa-francorchamps-2025.json', 'monte-carlo-2025.json']) {
    const { corners, scale, surface } = circuit(file)
    for (const target of corners) {
      const distance = turnDistance(scale, 1.1)
      let goal: Pose = { ...overviewPose('free', 1.5), target, distance }
      let pose = clearGround(goal, surface)
      let last = goal.polar
      // One round in three seconds, at 60 frames a second.
      for (let frame = 0; frame < 180; frame += 1) {
        goal = turnBy(goal, (Math.PI * 2) / 180, 0, surface)
        assert.ok(goal.polar <= last, `${file}: tilts back`)
        last = goal.polar
        const next = approach(pose, goal, 0.28, 0.095, surface)
        const tilt = (Math.abs(next.polar - pose.polar) * 180) / Math.PI
        assert.ok(tilt < 1, `${file}: tilts ${tilt} degrees in a frame`)
        pose = next
      }
    }
  }
})

test('the camera turns the short way round', () => {
  const to = { ...tilted, azimuth: 0.1 }
  near(between({ ...tilted, azimuth: Math.PI * 2 - 0.1 }, to, 0.5).azimuth, 0, 1e-9, 'azimuth')
})

test('facing north turns the view and keeps its place, zoom and tilt', () => {
  assert.deepEqual(faceNorth(tilted, level), { ...tilted, azimuth: 0 })
  const north = { ...tilted.target, z: tilted.target.z - 5 }
  const shown = project(faceNorth(tilted, level), north, 1.5)!
  near(shown.x, 0, 1e-9, 'x')
  assert.ok(shown.y > 0)
})

test('facing north keeps the camera out of the hills', () => {
  const { corners, surface } = circuit('spa-francorchamps-2025.json')
  for (const target of corners) {
    const eye = eyeOf(faceNorth({ target, distance: 12, azimuth: 2, polar: 1.55 }, surface))
    assert.ok(eye.y - surface(eye.x, eye.z) > 0.3)
  }
})

test('a pose is the same after a round trip through the place of its camera', () => {
  const back = poseBetween(eyeOf(tilted), tilted.target)
  near(back.distance, tilted.distance, 1e-9, 'distance')
  near(back.azimuth, tilted.azimuth, 1e-9, 'azimuth')
  near(back.polar, tilted.polar, 1e-9, 'polar')
})

test('the top-down overview has every circuit in frame', () => {
  for (const file of readdirSync('public/data').filter((name) => name !== 'races.json')) {
    const { points } = circuit(file)
    for (const aspect of [0.66, 0.774, 1.029, 1.56, 2.2]) {
      const pose = overviewPose('top', aspect)
      for (const point of points) {
        const { x, y } = project(pose, point, aspect)!
        assert.ok(Math.abs(x) < 1 && Math.abs(y) < 1, `${file} cut off at aspect ${aspect}`)
      }
    }
  }
})

test('a turn is shown from closer on a large circuit, and from further on a narrow canvas', () => {
  const [small, large] = [circuit('monte-carlo-2025.json').scale, circuit('jeddah-2025.json').scale]
  assert.ok(turnDistance(small, 1.5) > turnDistance(large, 1.5))
  assert.ok(turnDistance(small, 0.7) > turnDistance(small, 1.5))
})
