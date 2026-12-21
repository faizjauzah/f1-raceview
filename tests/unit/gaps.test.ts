import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { timeBehind } from '../../src/lib/gaps.ts'
import type { DriverData, RaceData } from '../../src/types.ts'

const load = (id: string): RaceData => JSON.parse(readFileSync(`public/data/${id}.json`, 'utf8'))
const hasSeconds = (shown: ReturnType<typeof timeBehind>) => shown !== null && 'seconds' in shown

/**
 * A round circuit, 500 m in radius, with cars that start together from the line.
 * `lapTime` is each car's seconds per lap, `delay` how long it waits to start.
 */
function circuit(cars: { code: string; lapTime: number; delay?: number }[]): RaceData {
  const duration = 1000
  const radius = 5000
  const at = (laps: number) => [
    Math.round(radius * Math.cos(2 * Math.PI * laps)),
    Math.round(radius * Math.sin(2 * Math.PI * laps)),
  ]
  const points = Array.from({ length: 101 }, (_, j) => [...at(j / 100), 0])
  const drivers = cars.map(({ code, lapTime, delay = 0 }) => {
    const laps = Array.from({ length: duration + 1 }, (_, t) => Math.max(0, t - delay) / lapTime)
    return {
      code,
      dnf: false,
      first: 0,
      last: duration,
      x: laps.map((lap) => at(lap)[0]),
      y: laps.map((lap) => at(lap)[1]),
      lap: laps.map((lap) => Math.floor(lap) + 1),
      speed: laps.map((_, t) => (t < delay ? 0 : 200)),
    } as unknown as DriverData
  })
  return {
    meta: { totalLaps: 10 },
    time: { step: 1, count: duration + 1 },
    track: { points },
    drivers,
  } as unknown as RaceData
}

test('interval: how long ago the car ahead passed the same point', () => {
  const race = circuit([
    { code: 'AAA', lapTime: 100 },
    { code: 'BBB', lapTime: 100, delay: 5 },
  ])
  const shown = timeBehind(race, 'BBB', 'AAA', 500)
  assert.ok(shown && 'seconds' in shown, `got ${JSON.stringify(shown)}`)
  assert.ok(Math.abs(shown.seconds - 5) < 0.1, `got ${shown.seconds}`)
  // The order on track does not match the one asked for.
  assert.equal(timeBehind(race, 'AAA', 'BBB', 500), null)
})

test('gap: measured to the leader the same way, across the field', () => {
  const race = circuit([
    { code: 'AAA', lapTime: 100 },
    { code: 'BBB', lapTime: 100, delay: 5 },
    { code: 'CCC', lapTime: 100, delay: 12 },
  ])
  const shown = timeBehind(race, 'CCC', 'AAA', 500)
  assert.ok(shown && 'seconds' in shown, `got ${JSON.stringify(shown)}`)
  assert.ok(Math.abs(shown.seconds - 12) < 0.1, `got ${shown.seconds}`)
})

test('laps behind: a lapped car shows whole laps, not seconds', () => {
  const race = circuit([
    { code: 'AAA', lapTime: 100 },
    { code: 'SLO', lapTime: 120 },
  ])
  // At 1000 s the leader has done 10 laps and the slow car 8.3.
  assert.deepEqual(timeBehind(race, 'SLO', 'AAA', 1000), { laps: 1 })
})

test('frozen feed: no time while a moving car stands still, and it returns after', () => {
  const race = circuit([
    { code: 'AAA', lapTime: 100 },
    { code: 'BBB', lapTime: 100, delay: 5 },
  ])
  const frozen = race.drivers[1]
  for (let t = 501; t <= 520; t += 1) {
    frozen.x[t] = frozen.x[500]
    frozen.y[t] = frozen.y[500]
  }
  assert.equal(timeBehind(race, 'BBB', 'AAA', 510), null)
  assert.ok(hasSeconds(timeBehind(race, 'BBB', 'AAA', 600)))
})

test('a frozen position feed has no time, and the time returns after it', () => {
  const race = load('sakhir-2025')
  // RUS's position stops at 4539 s, while the car reports 151 km/h, and never recovers.
  assert.ok(hasSeconds(timeBehind(race, 'RUS', 'PIA', 4530)))
  for (const index of [4545, 4570, 4631, 4660, 4690, 5000]) {
    assert.equal(timeBehind(race, 'RUS', 'PIA', index), null, `at ${index} s`)
  }
  // NOR's stops at 2982 s for 17 s.
  assert.ok(hasSeconds(timeBehind(race, 'NOR', 'PIA', 2970)))
  assert.equal(timeBehind(race, 'NOR', 'PIA', 2990), null)
  assert.ok(hasSeconds(timeBehind(race, 'NOR', 'PIA', 3030)))
})

test('cars on the same lap are never shown a lap apart', () => {
  const cases = [
    ['kuala-lumpur-2026', 'LAW', 'BOR', 46, 328],
    ['zandvoort-2026', 'STR', 'ALO', 46, 130],
    // A short stretch between two breaks in the feed.
    ['las-vegas-2026', 'STR', 'LAW', 4400, 4420],
  ] as const
  for (const [id, behind, ahead, from, to] of cases) {
    const race = load(id)
    for (let index = from; index <= to; index += 1) {
      const shown = timeBehind(race, behind, ahead, index)
      assert.ok(!(shown && 'laps' in shown), `${id} at ${index} s`)
    }
  }
})
