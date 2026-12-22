import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { lapEnds, leaderLapStarts } from '../../src/lib/lapChart.ts'
import type { RaceData } from '../../src/types.ts'

/** A race of hand-written frames, one digit per second: each car's lap and race position. */
function frames(cars: Record<string, { lap: string; pos: string }>): RaceData {
  const digits = (text: string) => [...text].map(Number)
  const drivers = Object.entries(cars).map(([code, { lap, pos }]) => ({
    code,
    lap: digits(lap),
    pos: digits(pos),
  }))
  return { time: { step: 1, count: drivers[0].lap.length }, drivers } as unknown as RaceData
}

/** AAA leads until BBB passes on AAA's second lap, then BBB wins. */
const duel = frames({
  AAA: { lap: '1112223333', pos: '1111122222' },
  BBB: { lap: '1111222333', pos: '2222211111' },
})

test('lap chart: each driver holds the race position they had when each lap ended', () => {
  assert.deepEqual(lapEnds(duel).get('AAA'), [
    { lap: 1, index: 3, position: 1 },
    { lap: 2, index: 6, position: 2 },
  ])
})

test('lap chart: only the winner completes the last lap, at the chequered flag', () => {
  assert.deepEqual(lapEnds(duel).get('BBB')?.at(-1), { lap: 3, index: 9, position: 1 })
  assert.equal(lapEnds(duel).get('AAA')?.at(-1)?.lap, 2)
})

test('lap chart: a DNF has no lap after their retirement', () => {
  // Norris stopped from second place on lap 65 of the 2025 Dutch Grand Prix.
  const race: RaceData = JSON.parse(readFileSync('public/data/zandvoort-2025.json', 'utf8'))
  const last = lapEnds(race).get('NOR')?.at(-1)
  assert.deepEqual([last?.lap, last?.position], [64, 2])
})

test('lap chart: a lap starts when the race leader starts it', () => {
  // AAA leads into lap 2; BBB leads into lap 3, although AAA started it first.
  assert.deepEqual(leaderLapStarts(duel), [0, 3, 7])
})
