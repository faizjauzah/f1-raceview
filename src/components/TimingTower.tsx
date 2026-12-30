import { useEffect, useRef, useState } from 'react'
import { ChevronsLeft, Crosshair } from 'lucide-react'
import { TimingBadges } from '@/components/TimingBadges'
import { ScrollArea } from '@/components/ui/scroll-area'
import { indexAt, isInPit, statusAt, TYRES } from '@/lib/data'
import { isActive, isOut } from '@/lib/drivers'
import { timeBehind } from '@/lib/gaps'
import type { RaceData } from '@/types'
import type { RefObject } from 'react'

type TimingTowerProps = {
  race: RaceData
  time: number
  selectedDriver: string | null
  /** A click on a row: may start or stop follow. */
  onClickDriver: (code: string) => void
  /** Arrow keys: change the selection only. */
  onSelectDriver: (code: string) => void
  onCollapse: () => void
  collapseButtonRef: RefObject<HTMLButtonElement | null>
}

type TimeMode = 'interval' | 'gap'

const MODES: Record<TimeMode, { label: string; title: string; leader: string }> = {
  interval: { label: 'Interval', title: 'Time to the car ahead', leader: 'Interval' },
  gap: { label: 'Gap', title: 'Time to the leader', leader: 'Leader' },
}
const MODE_KEY = 'raceview:timing-mode'
const RED_FLAG = 5

// Storage can be blocked by the browser; the choice then lasts until the panel closes.
function loadMode(): TimeMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'gap' ? 'gap' : 'interval'
  } catch {
    return 'interval'
  }
}

function saveMode(mode: TimeMode) {
  try {
    localStorage.setItem(MODE_KEY, mode)
  } catch {
    // Not saved.
  }
}

export function TimingTower({
  race,
  time,
  selectedDriver,
  onClickDriver,
  onSelectDriver,
  onCollapse,
  collapseButtonRef,
}: TimingTowerProps) {
  const index = indexAt(time, race.time.step, race.time.count)
  const previous = indexAt(Math.max(0, time - 10), race.time.step, race.time.count)
  const rowRefs = useRef(new Map<string, HTMLButtonElement>())
  const [mode, setMode] = useState(loadMode)

  const rows = race.drivers
    .map((driver) => ({
      driver,
      position: driver.pos[index],
      lap: driver.lap[index],
      tyre: driver.tyre[index],
      gained: driver.pos[previous] - driver.pos[index],
      active: isActive(driver, time),
      out: isOut(driver, time),
      inPit: isInPit(race, driver.code, time),
      stops: race.pits.filter((pit) => pit.driver === driver.code && pit.raceTime <= time + 1)
        .length,
    }))
    .sort((a, b) => a.position - b.position)

  const redFlag = statusAt(race, time) === RED_FLAG
  const running = rows.filter((row) => row.active)

  const timeCell = (row: (typeof rows)[number]) => {
    if (row.out) return { text: 'Out', battle: false }
    if (row.inPit) return { text: 'In pit', battle: false }
    const place = running.indexOf(row)
    if (redFlag || place < 0) return { text: '—', battle: false }
    if (place === 0) return { text: MODES[mode].leader, battle: false }
    const reference = running[mode === 'gap' ? 0 : place - 1]
    const behind = timeBehind(race, row.driver.code, reference.driver.code, index)
    if (!behind) return { text: '—', battle: false }
    if ('laps' in behind) {
      return { text: `+${behind.laps} lap${behind.laps > 1 ? 's' : ''}`, battle: false }
    }
    const seconds = behind.seconds.toFixed(1)
    return { text: `+${seconds}`, battle: mode === 'interval' && Number(seconds) < 1 }
  }

  const selectedPosition = rows.find((row) => row.driver.code === selectedDriver)?.position

  useEffect(() => {
    if (!selectedDriver) return
    const frame = requestAnimationFrame(() => {
      rowRefs.current.get(selectedDriver)?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [selectedDriver, selectedPosition])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b px-3 py-2">
        <h2 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-300">
          Live timing
        </h2>
        <div className="flex items-center gap-1.5">
          <div role="group" aria-label="Time shown" className="flex rounded border border-zinc-800">
            {(Object.keys(MODES) as TimeMode[]).map((value) => (
              <button
                key={value}
                type="button"
                title={MODES[value].title}
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value)
                  saveMode(value)
                }}
                className={`h-6 rounded-[3px] px-2 text-[9px] font-medium uppercase tracking-wider focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset ${
                  mode === value ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {MODES[value].label}
              </button>
            ))}
          </div>
          <button
            ref={collapseButtonRef}
            type="button"
            onClick={onCollapse}
            aria-label="Collapse live timing"
            aria-expanded
            title="Collapse live timing"
            className="flex size-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset"
          >
            <ChevronsLeft className="size-3.5" />
          </button>
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-[42px_1fr_36px_34px_60px] items-center gap-1 border-b px-3 py-2 text-[9px] font-medium uppercase tracking-[0.18em] text-zinc-500">
        <span>Pos</span>
        <span>Driver</span>
        <span className="text-center">Tyre</span>
        <span className="text-center">Lap</span>
        <span className="text-right">{MODES[mode].label}</span>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-0.5 p-2 pr-3">
          {rows.map((row) => {
            const { driver, position, lap, tyre, gained, active, stops } = row
            const { text, battle } = timeCell(row)
            const selected = driver.code === selectedDriver
            const tyreMeta = TYRES[tyre] ?? TYRES[0]
            return (
              <button
                key={driver.code}
                ref={(node) => {
                  if (node) rowRefs.current.set(driver.code, node)
                  else rowRefs.current.delete(driver.code)
                }}
                type="button"
                onClick={() => onClickDriver(driver.code)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  event.stopPropagation()
                  const current = rows.findIndex((row) => row.driver.code === driver.code)
                  const direction = event.key === 'ArrowDown' ? 1 : -1
                  const next =
                    current < 0
                      ? direction > 0
                        ? 0
                        : rows.length - 1
                      : (current + direction + rows.length) % rows.length
                  const target = rows[next]
                  if (!target) return
                  onSelectDriver(target.driver.code)
                  rowRefs.current.get(target.driver.code)?.focus()
                }}
                aria-pressed={selected}
                className={`group relative grid w-full grid-cols-[42px_1fr_36px_34px_60px] items-center gap-1 rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset ${
                  selected
                    ? 'bg-zinc-800/70 ring-1 ring-zinc-700'
                    : 'hover:bg-zinc-900/80'
                } ${active ? '' : 'opacity-45'}`}
              >
                <span
                  className="absolute inset-y-1 left-0 w-[2px] rounded-full"
                  style={{ backgroundColor: `#${driver.color}` }}
                />
                <span className="telemetry flex items-baseline gap-1 text-[11px] text-zinc-500">
                  {String(position).padStart(2, '0')}
                  {gained !== 0 && (
                    <span
                      title={`${gained > 0 ? 'Gained' : 'Lost'} in the last 10 seconds`}
                      className={`text-[9px] ${gained > 0 ? 'text-emerald-400' : 'text-red-400'}`}
                    >
                      <span aria-hidden>{gained > 0 ? '▲' : '▼'}</span>
                      <span className="sr-only">{gained > 0 ? 'gained' : 'lost'} </span>
                      {Math.abs(gained)}
                    </span>
                  )}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="telemetry text-xs font-semibold tracking-wide text-zinc-100">
                      {driver.code}
                    </span>
                    {selected && <Crosshair className="size-3 text-zinc-400" />}
                    <TimingBadges race={race} code={driver.code} time={time} />
                  </span>
                  <span className="block truncate text-[9px] leading-tight text-zinc-500">
                    {driver.team}
                  </span>
                </span>
                <span className="flex justify-center">
                  <span
                    title={tyreMeta.label}
                    className={`flex size-5 items-center justify-center rounded-full border text-[9px] font-bold ${tyreMeta.className}`}
                  >
                    {tyreMeta.short}
                  </span>
                </span>
                <span className="telemetry text-center text-[10px] text-zinc-400">L{lap}</span>
                <span className="text-right">
                  <span
                    data-testid={`time-${driver.code}`}
                    className={`telemetry block whitespace-nowrap text-[11px] uppercase ${
                      battle ? 'font-semibold text-amber-300' : 'text-zinc-300'
                    }`}
                  >
                    {text}
                  </span>
                  <span className="block text-[8px] text-zinc-500">
                    {stops === 0 ? 'no pit' : `${stops} pit${stops > 1 ? 's' : ''}`}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </ScrollArea>
    </div>
  )
}
