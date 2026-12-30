import { usePlaybackSnapshot } from '@/lib/playback'
import { compass, readingAt } from '@/lib/weather'
import type { RaceData } from '@/types'

/** The temperatures and the wind at the circuit, or nothing for a race without weather data. */
export function WeatherNumbers({ race, className }: { race: RaceData; className: string }) {
  const { time } = usePlaybackSnapshot()
  const reading = readingAt(race.weather, time)
  if (!reading) return null
  // In a narrow track view each number has its own line, to leave the width to the track card.
  return (
    <div
      data-testid="weather"
      className={`telemetry whitespace-nowrap rounded-md border border-zinc-800/70 px-2.5 py-1.5 text-right text-[10px] text-zinc-500 backdrop-blur ${className}`}
    >
      <div className="flex justify-end gap-x-2 [@container(max-width:479px)]:flex-col">
        <span>Air {Math.round(reading.air)}°C</span>
        <span>Track {Math.round(reading.track)}°C</span>
      </div>
      <div>
        <span className="[@container(max-width:479px)]:sr-only">Wind </span>
        {Math.round(reading.wind * 3.6)} km/h{' '}
        <span className="[@container(max-width:479px)]:sr-only">from </span>
        {compass(reading.windFrom)}
      </div>
    </div>
  )
}
