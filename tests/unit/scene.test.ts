import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  CAMERA_FOV,
  chaseHeading,
  findCrossover,
  makeTransform,
  orbitPosition,
  smoothHeights,
  trackReach,
} from '../../src/lib/scene.ts'
import type { Heading } from '../../src/lib/scene.ts'
import type { RaceData, TrackPoint } from '../../src/types.ts'

const load = (id: string): RaceData['track'] =>
  JSON.parse(readFileSync(`public/data/${id}.json`, 'utf8')).track

test('smoothing removes a step between bunched samples and keeps the hill', () => {
  const track = load('monte-carlo-2025')
  const heights = smoothHeights(track.points)
  const raw = track.points.map((point) => point[2])
  const steepest = (z: number[]) =>
    Math.max(
      ...track.points.slice(1).map(([x, y], index) => {
        const [px, py] = track.points[index]
        return Math.abs(z[index + 1] - z[index]) / Math.max(1, Math.hypot(x - px, y - py))
      }),
    )
  assert.ok(steepest(raw) > 1)
  assert.ok(steepest(heights) < 0.2)
  const range = (z: number[]) => Math.max(...z) - Math.min(...z)
  assert.ok(range(heights) > range(raw) * 0.97)
})

test('circuits run in their real direction seen from above', () => {
  const clockwise = (id: string) => {
    const track = load(id)
    const points = track.points.map(makeTransform(track).point)
    // From above, x points right and z points down the screen, so a positive area is clockwise.
    const area = points.reduce((sum, [x, , z], index) => {
      const [nextX, , nextZ] = points[(index + 1) % points.length]
      return sum + x * nextZ - nextX * z
    }, 0)
    return area > 0
  }
  for (const id of ['silverstone-2025', 'monza-2025', 'spa-2024']) assert.ok(clockwise(id), id)
  for (const id of ['interlagos-2025', 'austin-2025']) assert.ok(!clockwise(id), id)
})

test('a car keeps its own level where Suzuka crosses itself', () => {
  const { points, ...track } = load('suzuka-2025')
  const transform = makeTransform({ points, ...track })
  const [lower, upper] = [points[142], points[287]]
  const x = (lower[0] + upper[0]) / 2
  const y = (lower[1] + upper[1]) / 2
  const height = (z: number) => transform.point([x, y, z] as TrackPoint)[1]
  assert.ok(height(upper[2]) - height(lower[2]) > 0.5)
})

test('only Suzuka gets a bridge', () => {
  const bridges = readdirSync('public/data')
    // Hungaroring 2026 has a data warning: its track shape is unreliable.
    .filter((file) => file !== 'races.json' && file !== 'hungaroring-2026.json')
    .map((file) => file.replace('.json', ''))
    .filter((id) => {
      const track = load(id)
      const { point } = makeTransform(track)
      return findCrossover(track.points.map(point).map(([x, y, z]) => ({ x, y, z })))
    })
  assert.deepEqual(bridges, ['suzuka-2025', 'suzuka-2026'])
})

/** The centre line at 900 even steps, as the track mesh samples it. */
function centreLine(id: string) {
  const track = load(id)
  const { point, halfWidth } = makeTransform(track)
  const corners = track.points.map(point)
  const at = [0]
  for (let index = 1; index < corners.length; index += 1) {
    const [a, b] = [corners[index - 1], corners[index]]
    at.push(at[index - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))
  }
  const length = at[at.length - 1]
  let from = 0
  const points = Array.from({ length: 900 }, (_, index) => {
    const along = (length * index) / 900
    while (at[from + 1] < along) from += 1
    const t = (along - at[from]) / (at[from + 1] - at[from] || 1)
    const [x, y, z] = corners[from].map((value, axis) => value + (corners[from + 1][axis] - value) * t)
    return { x, y, z }
  })
  return { points, halfWidth, reach: trackReach(points, halfWidth, findCrossover(points)) }
}

test('side-by-side sections are trimmed so that the two parts never overlap', () => {
  for (const id of ['baku-2025', 'baku-2026', 'jeddah-2025', 'monaco-2024', 'monte-carlo-2025']) {
    const { points, halfWidth, reach } = centreLine(id)
    let trimmed = 0
    points.forEach((point, index) => {
      const before = points[(index + 899) % 900]
      const after = points[(index + 1) % 900]
      const along = Math.hypot(after.x - before.x, after.z - before.z)
      for (const [side, width] of [[1, reach[index].left], [-1, reach[index].right]]) {
        if (width === halfWidth) continue
        trimmed += 1
        // Room for the track edge line and some road.
        assert.ok(width > halfWidth * 0.18, `${id} ${index}: ${width}`)
        const x = point.x - (side * width * (after.z - before.z)) / along
        const z = point.z + (side * width * (after.x - before.x)) / along
        points.forEach((other, step) => {
          const apart = Math.min(Math.abs(step - index), 900 - Math.abs(step - index))
          if (apart > 40) assert.ok(Math.hypot(other.x - x, other.z - z) > width, `${id} ${index}`)
        })
      }
    })
    assert.ok(trimmed > 0, id)
  }
})

test('every other circuit, with the Suzuka bridge, keeps its full width', () => {
  const trimmed = readdirSync('public/data')
    .filter((file) => file !== 'races.json')
    .map((file) => file.replace('.json', ''))
    .filter((id) => {
      const { reach, halfWidth } = centreLine(id)
      return reach.some(({ left, right }) => Math.min(left, right) < halfWidth)
    })
  assert.deepEqual(trimmed, [
    'baku-2025',
    'baku-2026',
    'jeddah-2025',
    'monaco-2024',
    'monte-carlo-2025',
  ])
})

test('the chase camera heads where the car goes and holds that through a frozen position', () => {
  const track: Heading = [0, 1]
  const moving = chaseHeading({ x: 100, y: 200 }, { x: 400, y: 600 }, track, [0, -1])
  assert.deepEqual(moving, [0.6, 0.8])
  assert.deepEqual(chaseHeading({ x: 400, y: 600 }, { x: 400, y: 600 }, track, moving), moving)
  // Half a metre in a second is a car standing still, not a direction.
  assert.deepEqual(chaseHeading({ x: 400, y: 600 }, { x: 395, y: 600 }, track, moving), moving)
})

test('the chase camera does not turn round when the feed steps a car backwards', () => {
  const { track, drivers } = JSON.parse(readFileSync('public/data/bahrain-2024.json', 'utf8')) as RaceData
  const { direction } = makeTransform(track)
  const gasly = drivers.find((driver) => driver.code === 'GAS')!
  const at = (second: number) => ({ x: gasly.x[second], y: gasly.y[second] })
  const heading = (second: number, last: Heading) =>
    chaseHeading(
      at(second),
      at(second + 1),
      direction([gasly.x[second], gasly.y[second], gasly.z[second]]),
      last,
    )
  const before = heading(3089, [0, -1])
  assert.ok(at(3091).y < at(3090).y && at(3090).y > at(3089).y)
  assert.deepEqual(heading(3090, before), before)
})

test('the orbit view starts with the horizon in the top quarter and every circuit in frame', () => {
  const circuits = readdirSync('public/data')
    .filter((file) => file !== 'races.json')
    .map((file) => {
      const track = load(file.replace('.json', ''))
      return { file, points: track.points.map(makeTransform(track).point) }
    })
  // Canvas shapes: a tall phone, a phone, a 1440 px and a 1920 px desktop with panels, the shape
  // from which the camera stops moving back, an ultrawide.
  for (const aspect of [0.66, 0.774, 1.029, 1.344, 1.56, 2.2]) {
    const [, height, back] = orbitPosition(aspect)
    const half = Math.tan((CAMERA_FOV * Math.PI) / 360)
    // The camera looks at (0, 2, 0). In frame, x and y run from -1 to 1, as in three's projection;
    // done by hand because CI runs these tests without installing packages.
    const drop = height - 2
    const project = ([x, y, z]: [number, number, number]) => {
      const depth = (back * (back - z) - drop * (y - height)) / Math.hypot(drop, back)
      const up = (back * (y - height) + drop * (back - z)) / Math.hypot(drop, back)
      return { x: x / (depth * half * aspect), y: up / (depth * half) }
    }
    const horizon = project([0, height, -1e6]).y
    assert.ok(horizon > 0.5 && horizon < 1, `horizon at ${horizon} for aspect ${aspect}`)
    for (const { file, points } of circuits) {
      for (const point of points) {
        const { x, y } = project(point)
        assert.ok(Math.abs(x) < 0.97 && Math.abs(y) < 0.97, `${file} cut off at aspect ${aspect}`)
      }
    }
  }
})
