import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { tyreRows } from '../../src/lib/tyreChart.ts'
import type { RaceData, Stint } from '../../src/types.ts'

const SOFT = 1
const MEDIUM = 2
const HARD = 3

type Car = { lap: string; pos: string; stints: Stint[]; last?: number }

const stint = (tyre: number, firstLap: number, lastLap: number, fitted = 0, tyreAge = 0) => ({
  tyre,
  firstLap,
  lastLap,
  fitted,
  tyreAge,
})

/** A race of hand-written frames, one digit per second: each car's lap and race position. */
function frames(cars: Record<string, Car>): RaceData {
  const digits = (text: string) => [...text].map(Number)
  const drivers = Object.entries(cars).map(([code, { lap, pos, stints, last }]) => ({
    code,
    lap: digits(lap),
    pos: digits(pos),
    stints,
    first: 0,
    last: last ?? lap.length - 1,
  }))
  return { time: { step: 1, count: drivers[0].lap.length }, drivers } as unknown as RaceData
}

/** The laps of each bar in a driver's row, such as `M1-2`. */
function bars(race: RaceData, index: number, code: string) {
  const row = tyreRows(race, index).find(({ driver }) => driver.code === code)
  return row?.bars.map((bar) => `${'?SMHIW'[bar.tyre]}${bar.firstLap}-${bar.lastLap}`)
}

/** AAA crosses the line in the pit lane at 6 s and leaves on hard tyres at 7.4 s. BBB never stops. */
const race = frames({
  AAA: { lap: '111222333444', pos: '111111122222', stints: [stint(MEDIUM, 1, 2), stint(HARD, 3, 4, 7.4)] },
  BBB: { lap: '111122223333', pos: '222222211111', stints: [stint(SOFT, 1, 3)] },
})

test('tyre chart: the bar in progress ends at the current lap', () => {
  assert.deepEqual(bars(race, 0, 'AAA'), ['M1-1'])
  assert.deepEqual(bars(race, 5, 'BBB'), ['S1-2'])
})

test('tyre chart: a later stint is absent until its set is fitted', () => {
  assert.deepEqual(bars(race, 7, 'AAA')?.length, 1)
  assert.deepEqual(bars(race, 8, 'AAA'), ['M1-2', 'H3-3'])
  assert.deepEqual(bars(race, 11, 'AAA'), ['M1-2', 'H3-4'])
})

test('tyre chart: a running stint does not give away its last lap', () => {
  // The car is on lap 3 in the pit lane, still on the set whose last lap is 2.
  assert.deepEqual(bars(race, 6, 'AAA'), ['M1-3'])
})

test('tyre chart: a set fitted before the line starts on the next lap', () => {
  // As Piastri at Mexico City 2025: the pit exit comes before the lap counter moves on.
  const early = frames({
    AAA: { lap: '11112222', pos: '11111111', stints: [stint(SOFT, 1, 1), stint(SOFT, 2, 2, 2.5)] },
  })
  assert.deepEqual(bars(early, 3, 'AAA'), ['S1-1', 'S2-2'])
})

test('tyre chart: the rows follow race position, with drivers who are out at the bottom', () => {
  // The timing feed keeps AAA in race position 1 for two seconds after the car stopped.
  const field = frames({
    AAA: { lap: '11111111', pos: '11111133', stints: [], last: 3 },
    BBB: { lap: '11111111', pos: '33222222', stints: [] },
    CCC: { lap: '11111111', pos: '22333311', stints: [] },
  })
  const order = (index: number) =>
    tyreRows(field, index).map(({ driver, out }) => driver.code + (out ? ' out' : ''))
  assert.deepEqual(order(0), ['AAA', 'CCC', 'BBB'])
  assert.deepEqual(order(3), ['AAA', 'BBB', 'CCC'])
  assert.deepEqual(order(4), ['BBB', 'CCC', 'AAA out'])
  assert.deepEqual(order(7), ['CCC', 'BBB', 'AAA out'])
})

test("tyre chart: a retired driver's bar stops at their last lap", () => {
  // As Alonso at Las Vegas 2026: the lap counter moves on once after the car stopped.
  const field = frames({
    AAA: { lap: '1122233333', pos: '1111111111', stints: [stint(HARD, 1, 3)], last: 3.5 },
  })
  assert.deepEqual(bars(field, 9, 'AAA'), ['H1-2'])
})

test('tyre chart: a driver without stints, or who never started, has an empty row', () => {
  const field = frames({
    AAA: { lap: '1122', pos: '1111', stints: [] },
    BBB: { lap: '1111', pos: '2222', stints: [stint(SOFT, 1, 1)], last: 0 },
  })
  for (const index of [0, 3]) {
    assert.deepEqual(bars(field, index, 'AAA'), [])
    assert.deepEqual(bars(field, index, 'BBB'), [])
  }
})

test('tyre chart: an unknown compound stays unknown', () => {
  const field = frames({
    AAA: { lap: '1122', pos: '1111', stints: [stint(MEDIUM, 1, 1), stint(0, 2, 2, 1.5)] },
  })
  assert.deepEqual(bars(field, 3, 'AAA'), ['M1-1', '?2-2'])
})

test('tyre chart: a real race shows the stops made so far', () => {
  // Verstappen won in Bahrain in 2024 with stops on laps 17 and 37, for hard and then soft tyres.
  const bahrain: RaceData = JSON.parse(readFileSync('public/data/bahrain-2024.json', 'utf8'))
  const lap = (n: number) => bahrain.drivers.find(({ code }) => code === 'VER')!.lap.indexOf(n)
  assert.deepEqual(bars(bahrain, lap(10), 'VER'), ['S1-10'])
  assert.deepEqual(bars(bahrain, lap(30), 'VER'), ['S1-17', 'H18-30'])
  assert.deepEqual(bars(bahrain, bahrain.time.count - 1, 'VER'), ['S1-17', 'H18-37', 'S38-57'])
  assert.equal(tyreRows(bahrain, bahrain.time.count - 1)[0].driver.code, 'VER')
})
