import { useEffect, useMemo, useRef } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { TYRES } from '@/lib/data'
import { leaderLapStarts } from '@/lib/lapChart'
import { tyreRows } from '@/lib/tyreChart'
import type { TyreBar, TyreRow } from '@/lib/tyreChart'
import type { RaceData } from '@/types'

type TyreChartProps = {
  race: RaceData
  /** The frame at the current playback time; later stints are not drawn. */
  index: number
  selectedDriver: string | null
  onClickDriver: (code: string) => void
  onSeek: (time: number) => void
}

/** What a viewer can read about a stint: its compound, its laps, and the age of a used set. */
function barDetails({ tyre, firstLap, lastLap, tyreAge }: TyreBar) {
  const details = [
    (TYRES[tyre] ?? TYRES[0]).label,
    firstLap === lastLap ? `lap ${firstLap}` : `laps ${firstLap}–${lastLap}`,
  ]
  if (tyreAge) details.push(`${tyreAge} lap${tyreAge > 1 ? 's' : ''} old when fitted`)
  return details
}

function rowName({ driver, position, out, bars }: TyreRow) {
  const stints = bars.map((bar) => barDetails(bar).join(', ')).join('; ')
  return `${driver.code}, P${position}${out ? ', out' : ''}: ${stints || 'no stints'}`
}

export function TyreChart({ race, index, selectedDriver, onClickDriver, onSeek }: TyreChartProps) {
  const starts = useMemo(() => leaderLapStarts(race), [race])
  const rows = tyreRows(race, index)
  const selectedPlace = rows.findIndex((row) => row.driver.code === selectedDriver)
  const selectedRow = selectedPlace < 0 ? undefined : rows[selectedPlace]
  const selectedRef = useRef<HTMLButtonElement>(null)

  const { totalLaps } = race.meta
  const laps = starts.map((_, i) => i + 1).filter((lap) => lap === 1 || lap % 5 === 0)

  // The rows can scroll on a small screen, and the selected one moves when positions change.
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedDriver, selectedPlace])

  return (
    <div
      role="region"
      aria-label="Tyre chart"
      className="@container flex h-full select-none flex-col overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 scroll-pb-8 flex-col overflow-y-auto overflow-x-hidden pl-2 pr-3">
        <div className="flex flex-1 flex-col pt-1">
          {rows.map((row) => {
            const { driver, position, out, bars } = row
            const selected = row === selectedRow
            return (
              <button
                key={driver.code}
                ref={selected ? selectedRef : undefined}
                type="button"
                onClick={() => onClickDriver(driver.code)}
                aria-label={rowName(row)}
                aria-pressed={selected}
                className={`flex max-h-10 min-h-6 flex-1 items-stretch rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset ${
                  selected ? 'bg-zinc-800/70' : 'hover:bg-zinc-900/80'
                } ${selectedRow && !selected ? 'opacity-40' : out ? 'opacity-45' : ''}`}
              >
                <span className="telemetry flex w-14 shrink-0 items-center gap-1.5 text-[10px]">
                  <span className="w-5 text-right text-zinc-500">{out ? 'Out' : position}</span>
                  <span
                    className="border-l-2 pl-1 font-semibold leading-3 text-zinc-100"
                    style={{ borderColor: `#${driver.color}` }}
                  >
                    {driver.code}
                  </span>
                </span>
                <span className="relative my-0.5 flex-1 bg-zinc-900/60">
                  {bars.map((bar) => {
                    const tyre = TYRES[bar.tyre] ?? TYRES[0]
                    return (
                      <Tooltip key={bar.firstLap}>
                        <TooltipTrigger
                          render={<span />}
                          data-tyre-bar={bar.tyre}
                          className={`@container absolute inset-y-0 flex items-center justify-center overflow-hidden rounded-[3px] border border-r-2 bg-current/25 ${tyre.className}`}
                          style={{
                            left: `${((bar.firstLap - 1) / totalLaps) * 100}%`,
                            width: `${((bar.lastLap - bar.firstLap + 1) / totalLaps) * 100}%`,
                          }}
                        >
                          <span className="hidden text-[9px] font-bold leading-none @min-[10px]:block">
                            {tyre.short}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{barDetails(bar).join(' · ')}</TooltipContent>
                      </Tooltip>
                    )
                  })}
                </span>
              </button>
            )
          })}
        </div>

        <div className="sticky bottom-0 z-10 flex h-8 shrink-0 bg-[#09090b]">
          <span
            aria-hidden="true"
            className="flex w-14 shrink-0 items-center justify-end pr-3 text-[9px] text-zinc-500"
          >
            Lap
          </span>
          <div className="relative flex-1">
            {laps.map((lap) => (
              <button
                key={lap}
                type="button"
                onClick={() => onSeek(starts[lap - 1] * race.time.step)}
                aria-label={`Go to lap ${lap}`}
                title={`Go to lap ${lap}`}
                className={`telemetry absolute top-0 h-8 w-6 -translate-x-1/2 rounded text-[10px] text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset ${
                  lap % 10 === 5 ? 'hidden @lg:block' : ''
                }`}
                style={{ left: `${((lap - 0.5) / totalLaps) * 100}%` }}
              >
                {lap}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Always there, so the rows keep their size when a driver is selected. */}
      <p
        data-testid="tyre-details"
        className="no-scrollbar flex h-8 shrink-0 items-center gap-3 overflow-x-auto whitespace-nowrap border-t px-3 text-[10px] text-zinc-300"
      >
        {selectedRow ? (
          <>
            <span className="telemetry font-semibold text-zinc-100">{selectedRow.driver.code}</span>
            {selectedRow.bars.map((bar) => (
              <span key={bar.firstLap}>{barDetails(bar).join(' · ')}</span>
            ))}
            {selectedRow.bars.length === 0 && <span className="text-zinc-500">No stints</span>}
          </>
        ) : (
          <span className="text-zinc-500">Select a driver to read their stints.</span>
        )}
      </p>
    </div>
  )
}
