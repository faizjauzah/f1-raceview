import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ListedRace } from '../../src/types.ts'

const races = JSON.parse(readFileSync('public/data/races.json', 'utf8')) as ListedRace[]

/** The official results of both seasons, by round. */
const SEASONS: Record<number, string[]> = {
  2025: [
    'Australian', 'Chinese', 'Japanese', 'Bahrain', 'Saudi Arabian', 'Miami', 'Emilia Romagna',
    'Monaco', 'Spanish', 'Canadian', 'Austrian', 'British', 'Belgian', 'Hungarian', 'Dutch',
    'Italian', 'Azerbaijan', 'Singapore', 'United States', 'Mexico City', 'São Paulo', 'Las Vegas',
    'Qatar', 'Abu Dhabi',
  ],
  // The April races in Bahrain and Saudi Arabia were cancelled.
  2026: [
    'Australian', 'Chinese', 'Japanese', 'Miami', 'Canadian', 'Monaco', 'Barcelona', 'Austrian',
    'British', 'Belgian', 'Hungarian', 'Dutch', 'Italian', 'Spanish', 'Azerbaijan',
    'Bahrain Grand Prix in Malaysia', 'Singapore', 'United States', 'Mexico City', 'São Paulo',
    'Las Vegas', 'Qatar', 'Abu Dhabi',
  ],
}

for (const [year, names] of Object.entries(SEASONS)) {
  test(`the race list has every round of ${year}`, () => {
    const listed = races
      .filter((race) => race.year === Number(year))
      .sort((a, b) => a.round - b.round)
      .map((race) => `${race.round} ${race.name}`)
    const official = names.map(
      (name, index) => `${index + 1} ${name.includes('Grand Prix') ? name : `${name} Grand Prix`}`,
    )
    assert.deepEqual(listed, official)
  })
}
