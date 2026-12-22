import { useMemo } from 'react'
import { lapEnds, leaderLapStarts } from '@/lib/lapChart'
import type { RaceData } from '@/types'

type LapChartProps = {
  race: RaceData
  /** The frame at the current playback time; later laps are not drawn. */
  index: number
  selectedDriver: string | null
  onClickDriver: (code: string) => void
  onSeek: (time: number) => void
}

export function LapChart({ race, index, selectedDriver, onClickDriver, onSeek }: LapChartProps) {
  const ends = useMemo(() => lapEnds(race), [race])
  const starts = useMemo(() => leaderLapStarts(race), [race])
  // Percentages of the plot, so the whole race fits any screen without measuring it.
  const x = (lap: number) => ((lap - 1) / (race.meta.totalLaps - 1)) * 100
  const y = (position: number) => ((position - 0.5) / race.drivers.length) * 100

  const laps = starts.map((_, i) => i + 1).filter((lap) => lap === 1 || lap % 5 === 0)
  const positions = race.drivers.map((_, i) => i + 1).filter((p) => p === 1 || p % 5 === 0)

  const lines = race.drivers
    .flatMap((driver, i) => {
      const done = (ends.get(driver.code) ?? []).filter((end) => end.index <= index)
      const latest = done.at(-1)
      if (!latest) return []
      const secondDriver = race.drivers.slice(0, i).some((other) => other.team === driver.team)
      return [{ driver, done, latest, secondDriver, selected: driver.code === selectedDriver }]
    })
    // The selected line is drawn last, on top of the others.
    .sort((a, b) => Number(a.selected) - Number(b.selected))

  return (
    <div
      role="region"
      aria-label="Lap chart"
      className="@container h-full select-none overflow-hidden pb-8 pl-7 pr-10 pt-2"
    >
      <div className="relative h-full">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="absolute inset-0 size-full overflow-visible"
          fill="none"
          strokeLinejoin="round"
        >
          <g className="stroke-zinc-800/70">
            {positions.map((p) => (
              <line key={p} x1={0} x2={100} y1={y(p)} y2={y(p)} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
          {lines.map(({ driver, done, secondDriver, selected }) => {
            const points = done.map((end) => `${x(end.lap)},${y(end.position)}`).join(' ')
            return (
              <g key={driver.code}>
                <polyline
                  points={points}
                  stroke={`#${driver.color}`}
                  strokeWidth={selected ? 3 : 1.75}
                  strokeDasharray={secondDriver ? '5 3' : undefined}
                  opacity={selectedDriver && !selected ? 0.2 : 1}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
                {/* A wider invisible line, so a finger can hit it. */}
                <polyline
                  data-lap-line={driver.code}
                  points={points}
                  stroke="transparent"
                  strokeWidth={12}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="stroke"
                  className="cursor-pointer"
                  onClick={() => onClickDriver(driver.code)}
                />
              </g>
            )
          })}
        </svg>

        {positions.map((p) => (
          <span
            key={p}
            aria-hidden="true"
            className="telemetry absolute right-full mr-2 -translate-y-1/2 text-[10px] text-zinc-500"
            style={{ top: `${y(p)}%` }}
          >
            {p}
          </span>
        ))}

        {lines.map(({ driver, latest, selected }) => (
          <button
            key={driver.code}
            type="button"
            onClick={() => onClickDriver(driver.code)}
            aria-label={`${driver.code}, P${latest.position} after lap ${latest.lap}`}
            aria-pressed={selected}
            className={`telemetry absolute ml-1 -translate-y-1/2 border-l-2 bg-zinc-950/80 px-1 text-[10px] font-semibold leading-[8px] text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${
              selectedDriver && !selected ? 'opacity-40' : ''
            }`}
            style={{
              left: `${x(latest.lap)}%`,
              top: `${y(latest.position)}%`,
              borderColor: `#${driver.color}`,
            }}
          >
            {driver.code}
          </button>
        ))}

        {lines.length === 0 && (
          <p className="absolute inset-0 flex items-center justify-center text-center text-xs text-zinc-500">
            Lines appear when the first lap is complete.
          </p>
        )}

        <span
          aria-hidden="true"
          className="absolute right-full top-full mr-2.5 flex h-8 items-center text-[9px] text-zinc-500"
        >
          Lap
        </span>
        {laps.map((lap) => (
          <button
            key={lap}
            type="button"
            onClick={() => onSeek(starts[lap - 1] * race.time.step)}
            aria-label={`Go to lap ${lap}`}
            title={`Go to lap ${lap}`}
            className={`telemetry absolute top-full h-8 w-6 -translate-x-1/2 rounded text-[10px] text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset ${
              lap % 10 === 5 ? 'hidden @md:block' : ''
            }`}
            style={{ left: `${x(lap)}%` }}
          >
            {lap}
          </button>
        ))}
      </div>
    </div>
  )
}
