import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fastestLapAt, outstandingPenalties } from '../../src/lib/penalties.ts'
import type { RaceData } from '../../src/types.ts'

const load = (id: string): RaceData => JSON.parse(readFileSync(`public/data/${id}.json`, 'utf8'))
const shown = (race: RaceData, code: string, time: number) =>
  outstandingPenalties(race, code, time).map((penalty) => penalty.short)

test('a penalty is outstanding from its announcement until it is served', () => {
  const austin = load('austin-2026')
  assert.deepEqual(shown(austin, 'RUS', 800), [])
  assert.deepEqual(shown(austin, 'RUS', 827), ['+5s'])
  assert.deepEqual(shown(austin, 'RUS', 2365), ['+5s'])
  assert.deepEqual(shown(austin, 'RUS', 2367), [])
})

test('time penalties add up, and one left unserved stays to the end', () => {
  const interlagos = load('interlagos-2025')
  assert.deepEqual(shown(interlagos, 'TSU', 3000), ['+20s'])
  assert.deepEqual(shown(interlagos, 'TSU', 4000), ['+10s'])
  assert.deepEqual(shown(interlagos, 'TSU', interlagos.time.duration), ['+10s'])
})

test('drive-throughs and stop-gos show as DT and SG', () => {
  assert.deepEqual(shown(load('mexico-city-2025'), 'SAI', 4600), ['DT'])
  assert.deepEqual(shown(load('lusail-2025'), 'BEA', 3600), ['SG'])
})

test('the fastest lap belongs to whoever set it last by the playback time', () => {
  const austin = load('austin-2026')
  assert.equal(fastestLapAt(austin, 0), null)
  assert.equal(fastestLapAt(austin, 4100)?.driver, 'HAM')
  assert.equal(fastestLapAt(austin, 4177)?.driver, 'LEC')
  assert.equal(fastestLapAt(austin, austin.time.duration)?.lapTime, 97.976)
})
