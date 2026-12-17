import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { timeBehind } from '../src/lib/gaps'
import type { RaceData } from '../src/types'

const load = (id: string): RaceData => JSON.parse(readFileSync(`public/data/${id}.json`, 'utf8'))

test('a frozen position feed has no time, and the time returns after it', () => {
  const race = load('sakhir-2025')
  // RUS's position stops at 4539 s, while the car reports 151 km/h, and never recovers.
  expect(timeBehind(race, 'RUS', 'PIA', 4530)).toHaveProperty('seconds')
  for (const index of [4545, 4570, 4631, 4660, 4690, 5000]) {
    expect(timeBehind(race, 'RUS', 'PIA', index), `at ${index} s`).toBeNull()
  }
  // NOR's stops at 2982 s for 17 s.
  expect(timeBehind(race, 'NOR', 'PIA', 2970)).toHaveProperty('seconds')
  expect(timeBehind(race, 'NOR', 'PIA', 2990)).toBeNull()
  expect(timeBehind(race, 'NOR', 'PIA', 3030)).toHaveProperty('seconds')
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
      expect(shown !== null && 'laps' in shown, `${id} at ${index} s`).toBe(false)
    }
  }
})
