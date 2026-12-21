import { Timer } from 'lucide-react'
import { formatLapTime } from '@/lib/data'
import { fastestLapAt, outstandingPenalties } from '@/lib/penalties'
import type { RaceData } from '@/types'

type TimingBadgesProps = {
  race: RaceData
  code: string
  time: number
}

/** A driver's outstanding penalties and fastest-lap marker. Never affects race position. */
export function TimingBadges({ race, code, time }: TimingBadgesProps) {
  const penalties = outstandingPenalties(race, code, time)
  const fastest = fastestLapAt(race, time)
  return (
    <>
      {penalties.map((penalty, i) => (
        <span
          key={i}
          data-testid={`penalty-${code}`}
          title={`${penalty.label} outstanding`}
          className="telemetry shrink-0 rounded border border-red-500/40 px-1 text-[8px] font-semibold leading-tight text-red-300 sm:text-[9px]"
        >
          <span aria-hidden>{penalty.short}</span>
          <span className="sr-only">, {penalty.label} outstanding</span>
        </span>
      ))}
      {fastest?.driver === code && (
        <span
          data-testid={`fastest-${code}`}
          title={`Fastest lap ${formatLapTime(fastest.lapTime)} on lap ${fastest.lap}`}
          className="shrink-0 text-purple-400"
        >
          <Timer aria-hidden className="size-3" />
          <span className="sr-only">, fastest lap {formatLapTime(fastest.lapTime)}</span>
        </span>
      )}
    </>
  )
}
