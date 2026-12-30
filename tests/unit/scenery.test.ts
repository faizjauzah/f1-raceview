import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { findCrossover, makeTransform } from '../../src/lib/scene.ts'
import { acrossTrack, barrierPieces, LANE_WIDTH, layScenery, makeLand, nearestPoint, pitShift } from '../../src/lib/scenery.ts'
import type { ListedRace, RaceData, RaceMeta, SceneryData } from '../../src/types.ts'

const read = (file: string) => JSON.parse(readFileSync(`public/${file}`, 'utf8'))
const EMPTY: SceneryData = { location: [0, 0], street: false, pit: null, gravel: [], stands: [], buildings: [], trees: [] }

/** The newest race of every circuit, with its centre line at 900 even steps, as the viewer has it. */
const circuits = (() => {
  const newest = new Map<string, RaceMeta>()
  for (const race of read('data/races.json') as ListedRace[]) {
    if (race.noReplay || race.warnings?.includes('track-shape')) continue
    const known = newest.get(race.circuitName)
    if (!known || known.year < race.year) newest.set(race.circuitName, race)
  }
  return [...newest.values()].map((meta) => {
    const { track } = read(`data/${meta.file}`) as RaceData
    const transform = makeTransform(track)
    const corners = track.points.map(transform.point)
    const at = [0]
    for (let index = 1; index < corners.length; index += 1) {
      const [a, b] = [corners[index - 1], corners[index]]
      at.push(at[index - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]))
    }
    let from = 0
    const points = Array.from({ length: 900 }, (_, index) => {
      const along = (at[at.length - 1] * index) / 900
      while (at[from + 1] < along) from += 1
      const t = (along - at[from]) / (at[from + 1] - at[from] || 1)
      const [x, y, z] = corners[from].map((value, axis) => value + (corners[from + 1][axis] - value) * t)
      return { x, y, z }
    })
    const id = meta.circuitName.toLowerCase().replaceAll(' ', '-')
    return { id, transform, points }
  })
})()
const scenic = (read('scenery/index.json') as string[]).map((id) => {
  const circuit = circuits.find((item) => item.id === id)
  assert.ok(circuit, `scenery for an unknown circuit: ${id}`)
  const data = read(`scenery/${id}.json`) as SceneryData
  return { ...circuit, data, layout: layScenery(data, circuit.points, circuit.transform) }
})

test('the land stays under the road, over its whole width, on every circuit', () => {
  for (const { id, transform, points } of circuits) {
    const crossover = findCrossover(points)
    const land = makeLand(points, transform.halfWidth, crossover)
    points.forEach((point, index) => {
      // Under a bridge the land follows the lower road, so the upper one is far above it anyway.
      const across = acrossTrack(points, index)
      for (const offset of [-1, 0, 1]) {
        const x = point.x + across.x * offset * transform.halfWidth
        const z = point.z + across.z * offset * transform.halfWidth
        assert.ok(land.height(x, z) < point.y, `${id} ${index}: ${land.height(x, z) - point.y}`)
      }
    })
  }
})

test('buildings stay off the road and out of the pit lane', () => {
  for (const { id, transform, points, data, layout } of scenic) {
    if (data.buildings.length > 0) assert.ok(layout.buildings.length > 0, `${id}: none has room`)
    for (const { outline, height } of layout.buildings) {
      assert.ok(height > 0, id)
      for (const { x, z } of outline) {
        assert.ok(nearestPoint(points, x, z).distance > transform.halfWidth, id)
        const lane = layout.lane && nearestPoint(layout.lane.drawn, x, z).distance
        assert.ok(lane === null || lane > transform.halfWidth * LANE_WIDTH, `${id}: in the pit lane`)
      }
    }
  }
})

test('no tree grows through a building', () => {
  const data: SceneryData = {
    ...EMPTY,
    buildings: [{ height: 10, outline: [[-500, 900], [500, 900], [500, 1900], [-500, 1900]] }],
    trees: [[0, 1400], [900, 1400]],
  }
  const points = Array.from({ length: 100 }, (_, index) => ({ x: index - 50, y: 0, z: 0 }))
  const transform = { ...circuits[0].transform, point: ([x, y]: number[]) => [x / 100, 0, -y / 100] }
  const { buildings, trees } = layScenery(data, points, transform as typeof circuits[0]['transform'])
  assert.equal(buildings.length, 1)
  assert.equal(trees.length, 1)
})

test('the barrier stays off the road on every circuit', () => {
  for (const { id, transform, points } of circuits) {
    const pieces = barrierPieces(layScenery(EMPTY, points, transform))
    assert.ok(pieces.length > 900, `${id}: ${pieces.length} pieces`)
    for (const [from] of pieces) {
      assert.ok(nearestPoint(points, from.x, from.z).distance > transform.halfWidth, id)
    }
  }
})

test('grandstands and trees stand clear of the road and the pit lane', () => {
  assert.ok(readdirSync('public/scenery').length === scenic.length + 1)
  for (const { id, transform, points, layout } of scenic) {
    for (const place of [...layout.trees, ...layout.stands.flat()]) {
      assert.ok(nearestPoint(points, place.x, place.z).distance > transform.halfWidth * 1.1, id)
      if (!layout.lane) continue
      const lane = nearestPoint(layout.lane.drawn, place.x, place.z).distance
      assert.ok(lane > transform.halfWidth * LANE_WIDTH, `${id}: in the pit lane`)
    }
  }
})

test('the pit lane runs beside the road at the boxes, and a car in it is moved onto it', () => {
  for (const { id, transform, points, layout } of scenic) {
    if (!layout.lane) continue
    const { real, drawn, boxes } = layout.lane
    for (let index = boxes[0]; index <= boxes[1]; index += 1) {
      const { distance } = nearestPoint(points, drawn[index].x, drawn[index].z)
      assert.ok(distance > transform.halfWidth * (1 + LANE_WIDTH), `${id} ${index}: ${distance}`)
      const shift = pitShift(layout.lane, real[index].x, real[index].z)
      assert.ok(Math.abs(real[index].x + shift.x - drawn[index].x) < 1e-6, id)
      assert.ok(Math.abs(real[index].z + shift.z - drawn[index].z) < 1e-6, id)
    }
    // At its ends the lane is on the recorded line, so a car never jumps on its way in or out.
    for (const end of [real[0], real[real.length - 1]]) {
      const shift = pitShift(layout.lane, end.x, end.z)
      assert.ok(Math.hypot(shift.x, shift.z) < 1e-6, id)
    }
  }
})
