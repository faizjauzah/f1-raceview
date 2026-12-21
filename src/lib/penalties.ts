import type { RaceData, StewardEntry } from '@/types'

export type PenaltyBadge = { short: string; label: string }

/**
 * A driver's outstanding penalties at a playback time: time penalties summed into
 * one badge, then each drive-through and stop-go. A served message clears the
 * oldest outstanding penalty of the same type, preferring the same seconds.
 */
export function outstandingPenalties(race: RaceData, code: string, time: number): PenaltyBadge[] {
  const outstanding: StewardEntry[] = []
  for (const entry of race.stewards) {
    if (entry.raceTime > time || entry.drivers[0] !== code) continue
    if (entry.kind === 'penalty') outstanding.push(entry)
    if (entry.kind !== 'served') continue
    const sameType = (item: StewardEntry) => item.penalty === entry.penalty
    let index = outstanding.findIndex((item) => sameType(item) && item.seconds === entry.seconds)
    if (index < 0) index = outstanding.findIndex(sameType)
    if (index >= 0) outstanding.splice(index, 1)
  }
  const seconds = outstanding.reduce((sum, item) => sum + (item.penalty === 'time' ? (item.seconds ?? 0) : 0), 0)
  const badges = seconds ? [{ short: `+${seconds}s`, label: `${seconds}s time penalty` }] : []
  for (const item of outstanding) {
    if (item.penalty === 'drive-through') badges.push({ short: 'DT', label: 'Drive-through penalty' })
    const stopGo = item.seconds === null ? 'Stop-go penalty' : `${item.seconds}s stop-go penalty`
    if (item.penalty === 'stop-go') badges.push({ short: 'SG', label: stopGo })
  }
  return badges
}

/** The fastest lap held at a playback time, or null before anyone sets one. */
export function fastestLapAt(race: RaceData, time: number) {
  return race.fastestLaps.findLast((lap) => lap.raceTime <= time) ?? null
}
