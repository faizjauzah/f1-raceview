import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { lightAt, momentAt, overcast, sunAt, sunDirection } from '../../src/lib/sunlight.ts'
import type { Light } from '../../src/lib/sunlight.ts'
import type { RaceData, SceneryData } from '../../src/types.ts'

const read = (file: string) => JSON.parse(readFileSync(`public/${file}`, 'utf8'))
const near = (value: number, expected: number, reach: number, what: string) =>
  assert.ok(Math.abs(value - expected) < reach, `${what}: ${value}, not ${expected}`)

/** The sun at the start and the finish of a race. */
function raceSun(race: string, circuit: string) {
  const { time } = read(`data/${race}.json`) as RaceData
  const { location } = read(`scenery/${circuit}.json`) as SceneryData
  return [0, time.duration].map((at) => sunAt(momentAt(time, at), location))
}

test('the sun stands where the US Naval Observatory has it', () => {
  // From its celestial navigation service, aa.usno.navy.mil/data/celnav.
  const known: [string, [number, number], height: number, azimuth: number][] = [
    ['2025-07-06T14:00:00Z', [52.0733, -1.0147], 53.65, 226.52],
    ['2025-03-16T02:20:00Z', [-37.8497, 144.968], 53.79, 3.71],
    ['2025-03-16T04:00:00Z', [-37.8497, 144.968], 48.19, 324.46],
    ['2025-12-07T13:00:00Z', [24.4672, 54.6031], 5.97, 241.75],
    ['2025-11-09T17:00:00Z', [-23.7036, -46.6997], 59.04, 276.25],
    ['2026-05-03T17:00:00Z', [25.9581, -80.2389], 79.05, 156.88],
  ]
  for (const [moment, place, height, azimuth] of known) {
    const sun = sunAt(Date.parse(moment), place)
    near(sun.height, height, 0.1, `${moment} height`)
    near(sun.azimuth, azimuth, 0.1, `${moment} azimuth`)
  }
})

test('the sun is on the horizon at sunset', () => {
  // The Naval Observatory's sunsets, to the minute. The air lifts the sun, so it is really 0.83° under.
  near(sunAt(Date.parse('2025-11-23T00:29:00Z'), [36.1162, -115.168]).height, -0.83, 0.2, 'Las Vegas')
  near(sunAt(Date.parse('2025-10-05T10:56:00Z'), [1.2914, 103.864]).height, -0.83, 0.2, 'Singapore')
})

test('races are run in the light they really had', () => {
  const expected: [string, string, start: number, finish: number][] = [
    ['las-vegas-2025', 'las-vegas', -43, -59],
    ['lusail-2025', 'lusail', -31, -50],
    ['jeddah-2025', 'jeddah', -18, -35],
    ['singapore-2025', 'singapore', -18, -43],
    ['bahrain-2024', 'sakhir', -6, -27],
    ['sakhir-2025', 'sakhir', -2, -22],
    ['yas-marina-circuit-2025', 'yas-marina-circuit', 5, -13],
    ['kuala-lumpur-2026', 'kuala-lumpur', 37, 10],
    ['mexico-city-2026', 'mexico-city', 48, 21],
    ['silverstone-2025', 'silverstone', 53, 40],
    ['miami-2026', 'miami', 79, 69],
  ]
  for (const [race, circuit, start, finish] of expected) {
    const [first, last] = raceSun(race, circuit)
    near(first.height, start, 1, `${race} start`)
    near(last.height, finish, 1, `${race} finish`)
  }
})

test('the scene has the sun on its real side', () => {
  const west = sunDirection({ height: 10, azimuth: 270 })
  assert.ok(west.x < -0.9 && Math.abs(west.z) < 0.01 && west.y > 0.1)
  const south = sunDirection({ height: 10, azimuth: 180 })
  assert.ok(south.z > 0.9 && Math.abs(south.x) < 0.01)
})

test('the floodlighting is off by day, on at night, and comes on during Abu Dhabi', () => {
  for (const height of [8, 10, 40, 90]) assert.equal(lightAt(height).floodlighting, 0)
  for (const height of [-6, -20, -90]) assert.equal(lightAt(height).floodlighting, 1)
  const [start, finish] = raceSun('yas-marina-circuit-2025', 'yas-marina-circuit')
  assert.ok(lightAt(start.height).floodlighting < 0.25)
  assert.equal(lightAt(finish.height).floodlighting, 1)
})

test('there is no sun and no shadow at night, and the light never jumps', () => {
  const night = lightAt(-1)
  assert.equal(night.sun, 0)
  assert.equal(night.shadow, 0)
  const numbers = (light: Light) => Object.values(light).flat() as number[]
  let before = numbers(lightAt(-90))
  for (let height = -89.9; height <= 90; height += 0.1) {
    const now = numbers(lightAt(height))
    now.forEach((value, index) => {
      assert.ok(Number.isFinite(value) && value >= 0)
      near(value, before[index], 0.06, `value ${index} at ${height.toFixed(1)}°`)
    })
    before = now
  }
})

test('clouds take the sun, its shadows and the colour out of the sky', () => {
  const spread = (color: number[]) => Math.max(...color) - Math.min(...color)
  for (const height of [2, 10, 30, 60]) {
    const clear = lightAt(height)
    assert.deepEqual(overcast(clear, 0), clear)
    const grey = overcast(clear, 1)
    assert.ok(grey.sun < clear.sun * 0.3 && grey.shadow < clear.shadow * 0.5, `sun at ${height}°`)
    assert.equal(grey.disc, 0)
    assert.equal(grey.glow, 0)
    for (const part of ['zenith', 'horizon', 'skyColor', 'sunColor'] as const) {
      assert.ok(spread(grey[part]) < 0.08, `${part} at ${height}°`)
    }
    // Less light in all, but clouds scatter the sun's light, so it is still day.
    const total = (light: Light) => light.sun + light.sky
    if (height > 20) assert.ok(grey.sky > clear.sky * 1.1, `light of the clouds at ${height}°`)
    assert.ok(total(grey) < total(clear) * 0.8 && total(grey) > total(clear) * 0.35, `light at ${height}°`)
  }
})

test('a cloudy night is as dark as a clear one, with the same floodlighting', () => {
  const [clear, cloudy] = [lightAt(-20), overcast(lightAt(-20), 1)]
  assert.equal(cloudy.floodlighting, clear.floodlighting)
  assert.ok(Math.max(...cloudy.zenith, ...cloudy.horizon) < 0.25)
})

test('the sky clouds over without a jump', () => {
  const numbers = (light: Light) => Object.values(light).flat() as number[]
  let before = numbers(overcast(lightAt(40), 0))
  for (let cloud = 0.01; cloud <= 1; cloud += 0.01) {
    const now = numbers(overcast(lightAt(40), cloud))
    now.forEach((value, index) => near(value, before[index], 0.06, `value ${index} at ${cloud.toFixed(2)}`))
    before = now
  }
})
