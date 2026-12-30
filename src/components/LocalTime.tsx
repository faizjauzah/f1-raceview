import { localTime } from '@/lib/localTime'
import { usePlaybackSnapshot } from '@/lib/playback'
import type { RaceData } from '@/types'

/** The time of day at the circuit, on its own line in the track card. */
export function LocalTime({ race }: { race: RaceData }) {
  const { time } = usePlaybackSnapshot()
  return (
    <div data-testid="local-time" className="telemetry mt-1 text-[10px] text-zinc-500">
      {localTime(race.time, time)} local time
    </div>
  )
}
