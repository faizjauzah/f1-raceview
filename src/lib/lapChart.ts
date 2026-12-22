import type { RaceData } from '@/types'

/** A lap a driver completed, the frame it ended on, and the race position held then. */
export type LapEnd = { lap: number; index: number; position: number }

/** Every lap each driver completed in the race window. */
export function lapEnds(race: RaceData): Map<string, LapEnd[]> {
  return new Map(
    race.drivers.map(({ code, lap, pos }) => {
      const ends: LapEnd[] = []
      for (let i = 1; i < lap.length; i += 1) {
        if (lap[i] > lap[i - 1]) ends.push({ lap: lap[i] - 1, index: i, position: pos[i] })
      }
      // The frames stop at the winner's chequered flag, so no frame starts a next lap.
      const flag = lap.length - 1
      if (pos[flag] === 1) ends.push({ lap: lap[flag], index: flag, position: 1 })
      return [code, ends]
    }),
  )
}

/** The frame each lap starts on for the race leader; lap 1 is the first entry. */
export function leaderLapStarts(race: RaceData): number[] {
  const starts: number[] = []
  for (let i = 0; i < race.time.count; i += 1) {
    const lap = race.drivers.find((driver) => driver.pos[i] === 1)?.lap[i] ?? 0
    while (starts.length < lap) starts.push(i)
  }
  return starts
}
