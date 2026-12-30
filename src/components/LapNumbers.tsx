import { useMemo } from 'react'
import { leaderLapStarts } from '@/lib/lapChart'
import type { RaceData } from '@/types'

type LapNumbersProps = {
  race: RaceData
  /** Where a lap's number stands, as a percentage of the width. */
  x: (lap: number) => number
  onSeek: (time: number) => void
}

/** The lap numbers under a chart. Each one seeks to the race leader's start of that lap. */
export function LapNumbers({ race, x, onSeek }: LapNumbersProps) {
  const starts = useMemo(() => leaderLapStarts(race), [race])
  const laps = starts.map((_, i) => i + 1).filter((lap) => lap === 1 || lap % 5 === 0)

  return laps.map((lap) => (
    <button
      key={lap}
      type="button"
      onClick={() => onSeek(starts[lap - 1] * race.time.step)}
      aria-label={`Go to lap ${lap}`}
      title={`Go to lap ${lap}`}
      className={`telemetry absolute inset-y-0 w-6 -translate-x-1/2 rounded text-[10px] text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset ${
        lap % 10 === 5 ? 'hidden @md:block' : ''
      }`}
      style={{ left: `${x(lap)}%` }}
    >
      {lap}
    </button>
  ))
}
