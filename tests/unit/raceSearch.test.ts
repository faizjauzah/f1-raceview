import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { matchesRace } from '../../src/lib/raceSearch.ts'
import type { ListedRace } from '../../src/types.ts'

const races = JSON.parse(readFileSync('public/data/races.json', 'utf8')) as ListedRace[]
const find = (query: string) =>
  races.filter((race) => matchesRace(race, query)).map((race) => race.id)

test('an empty search shows every race', () => {
  assert.equal(find('').length, races.length)
  assert.equal(find('   ').length, races.length)
})

test('a race is found by name, circuit, city, country and other circuit names', () => {
  for (const query of ['Bahrain Grand Prix in Malaysia', 'kuala', 'Sepang', 'malaysia']) {
    assert.deepEqual(find(query), ['kuala-lumpur-2026'], query)
  }
  assert.deepEqual(find('COTA'), ['austin-2026', 'austin-2025'])
  assert.deepEqual(find('Barcelona'), ['catalunya-2026', 'catalunya-2025'])
  assert.deepEqual(find('UK'), ['silverstone-2026', 'silverstone-2025'])
})

test('accents and capitals do not matter', () => {
  assert.deepEqual(find('sao paulo'), ['interlagos-2026', 'interlagos-2025'])
  assert.deepEqual(find('SÃO PAULO'), find('sao paulo'))
})

test('words combine, in any order', () => {
  assert.deepEqual(find('monza 2025'), ['monza-2025'])
  assert.deepEqual(find('2025 italian gp'), ['monza-2025'])
  assert.deepEqual(find('spa-francorchamps 2024'), ['spa-2024'])
})

test('a round is matched as a whole number', () => {
  assert.deepEqual(find('2026 round 1'), ['melbourne-2026'])
  assert.deepEqual(find('r6 2026'), ['monte-carlo-2026'])
  assert.equal(find('2026').length, 23)
  assert.equal(find('20').length, races.length)
})

test('an unknown race is not found', () => {
  assert.deepEqual(find('atlantis'), [])
  assert.deepEqual(find('monza 2024'), [])
})
