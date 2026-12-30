import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { localTime } from '../../src/lib/localTime.ts'
import type { RaceData } from '../../src/types.ts'

const load = (race: string) =>
  (JSON.parse(readFileSync(`public/data/${race}.json`, 'utf8')) as RaceData).time

const zone = process.env.TZ
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

test('a race starts at the time of day it had at the circuit', () => {
  // Las Vegas is still on the day before its UTC date.
  assert.equal(localTime(load('las-vegas-2025'), 0), '20:04')
  assert.equal(localTime(load('singapore-2025'), 0), '20:03')
})

test('it follows the playback time, and goes on after midnight', () => {
  const late = { start: '2025-11-23T07:58:30.250000+00:00', gmtOffset: -8 * 3600 }
  assert.equal(localTime(late, 0), '23:58')
  assert.equal(localTime(late, 89), '23:59')
  assert.equal(localTime(late, 90), '00:00')
  assert.equal(localTime(late, 3690), '01:00')
})

test('it is the same in every time zone of the viewer', () => {
  const race = load('las-vegas-2025')
  const hours = new Set<number>()
  for (const viewer of ['UTC', 'Asia/Jakarta', 'America/New_York', 'Pacific/Kiritimati']) {
    process.env.TZ = viewer
    hours.add(new Date(race.start).getHours())
    assert.equal(localTime(race, 0), '20:04', viewer)
  }
  assert.equal(hours.size, 4, 'the test did not change the time zone')
})
