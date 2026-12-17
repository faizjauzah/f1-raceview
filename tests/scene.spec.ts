import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { findCrossover, makeTransform, smoothHeights } from '../src/lib/scene'
import type { RaceData, TrackPoint } from '../src/types'

const load = (id: string): RaceData['track'] =>
  JSON.parse(readFileSync(`public/data/${id}.json`, 'utf8')).track

test('smoothing removes a step between bunched samples and keeps the hill', () => {
  const track = load('monte-carlo-2025')
  const heights = smoothHeights(track.points)
  const raw = track.points.map((point) => point[2])
  const steepest = (z: number[]) =>
    Math.max(
      ...track.points.slice(1).map(([x, y], index) => {
        const [px, py] = track.points[index]
        return Math.abs(z[index + 1] - z[index]) / Math.max(1, Math.hypot(x - px, y - py))
      }),
    )
  expect(steepest(raw)).toBeGreaterThan(1)
  expect(steepest(heights)).toBeLessThan(0.2)
  const range = (z: number[]) => Math.max(...z) - Math.min(...z)
  expect(range(heights)).toBeGreaterThan(range(raw) * 0.97)
})

test('a car keeps its own level where Suzuka crosses itself', () => {
  const { points, ...track } = load('suzuka-2025')
  const transform = makeTransform({ points, ...track })
  const [lower, upper] = [points[142], points[287]]
  const x = (lower[0] + upper[0]) / 2
  const y = (lower[1] + upper[1]) / 2
  const height = (z: number) => transform.point([x, y, z] as TrackPoint)[1]
  expect(height(upper[2]) - height(lower[2])).toBeGreaterThan(0.5)
})

test('only Suzuka gets a bridge', () => {
  const bridges = readdirSync('public/data')
    // Hungaroring 2026 has a broken position feed: https://github.com/faizjauzah/f1-raceview/issues/3
    .filter((file) => file !== 'races.json' && file !== 'hungaroring-2026.json')
    .map((file) => file.replace('.json', ''))
    .filter((id) => {
      const track = load(id)
      const { point } = makeTransform(track)
      return findCrossover(track.points.map(point).map(([x, y, z]) => ({ x, y, z })))
    })
  expect(bridges).toEqual(['suzuka-2025', 'suzuka-2026'])
})
