import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronsRight, ListFilter, MapPin, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Switch } from '@/components/ui/switch'
import {
  eventDrivers,
  formatEventTime,
  formatLapTime,
  formatPenalty,
  formatSeconds,
  raceEvents,
  STEWARD_LABELS,
  TYRES,
} from '@/lib/data'
import type { FeedItem, RaceData } from '@/types'
import type { RefObject } from 'react'

type Filter = 'all' | FeedItem['kind']

const FILTERS: Record<Filter, string> = {
  all: 'All',
  overtake: 'Overtakes',
  pit: 'Pit stops',
  retirement: 'Retired',
  penalty: 'Penalties',
  investigation: 'Investigations',
  fastest: 'Fastest laps',
}

const BADGES: Record<FeedItem['kind'], { label: string; className: string }> = {
  overtake: {
    label: 'Overtake',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  },
  pit: { label: 'Pit', className: 'border-amber-500/30 bg-amber-500/10 text-amber-400' },
  retirement: { label: 'Retired', className: 'border-red-500/30 bg-red-500/10 text-red-400' },
  penalty: { label: 'Penalty', className: 'border-orange-500/30 bg-orange-500/10 text-orange-400' },
  investigation: { label: 'Stewards', className: 'border-sky-500/30 bg-sky-500/10 text-sky-400' },
  fastest: {
    label: 'Fastest lap',
    className: 'border-purple-500/30 bg-purple-500/10 text-purple-400',
  },
}

/** The stewards' reason in sentence case: `Causing a collision`. */
function Reason({ text }: { text: string | null }) {
  if (!text) return null
  return <span className="text-zinc-500"> · {text.charAt(0) + text.slice(1).toLowerCase()}</span>
}

type EventFeedProps = {
  race: RaceData
  selectedDriver: string | null
  highlightKey: string | null
  onSeekEvent: (item: FeedItem) => void
  onCollapse: () => void
  collapseButtonRef: RefObject<HTMLButtonElement | null>
}

function DriverCode({ code, color }: { code: string; color?: string }) {
  return (
    <span className="inline-flex items-baseline gap-1 font-medium text-zinc-200">
      <span
        className="inline-block size-1.5 self-center rounded-full"
        style={{ backgroundColor: color ? `#${color}` : '#71717a' }}
      />
      <span className="telemetry">{code}</span>
    </span>
  )
}

function Compound({ name }: { name: string | null }) {
  const code = { SOFT: 1, MEDIUM: 2, HARD: 3, INTERMEDIATE: 4, WET: 5 }[name ?? ''] ?? 0
  const tyre = TYRES[code]
  return (
    <span
      className={`rounded-full border px-1.5 py-0.5 text-[8px] font-semibold ${tyre.className}`}
    >
      {tyre.short}
    </span>
  )
}

export function EventFeed({
  race,
  selectedDriver,
  highlightKey,
  onSeekEvent,
  onCollapse,
  collapseButtonRef,
}: EventFeedProps) {
  const [filter, setFilter] = useState<Filter>('all')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [query, setQuery] = useState('')
  const itemRefs = useRef(new Map<string, HTMLButtonElement>())
  const lastHighlight = useRef<string | null>(null)
  const drivers = useMemo(
    () => new Map(race.drivers.map((driver) => [driver.code, driver])),
    [race.drivers],
  )
  const all = useMemo(() => raceEvents(race), [race])
  const search = query.trim().toLowerCase()

  useEffect(() => {
    if (!highlightKey) {
      lastHighlight.current = null
      return
    }
    const node = itemRefs.current.get(highlightKey)
    node?.scrollIntoView({ block: 'nearest' })
    if (lastHighlight.current && lastHighlight.current !== highlightKey) {
      node?.focus({ preventScroll: true })
    }
    lastHighlight.current = highlightKey
  }, [highlightKey])

  const matchesSearch = (code: string) => {
    if (!search) return true
    const driver = drivers.get(code)
    if (!driver) return code.toLowerCase().includes(search)
    return [driver.code, driver.name, driver.team].some((value) =>
      value.toLowerCase().includes(search),
    )
  }

  const items = all.filter((item) => {
    if (filter !== 'all' && item.kind !== filter) return false
    const codes = eventDrivers(item)
    if (!codes.some(matchesSearch)) return false
    if (selectedOnly && !(selectedDriver && codes.includes(selectedDriver))) return false
    return true
  })

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b px-3 py-2">
        <h2 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-300">
          Events
        </h2>
        <div className="flex items-center gap-1.5">
          <span aria-live="polite" className="text-[9px] text-zinc-600">
            {items.length} {items.length === 1 ? 'event' : 'events'}
          </span>
          <button
            ref={collapseButtonRef}
            type="button"
            onClick={onCollapse}
            aria-label="Collapse events"
            aria-expanded
            title="Collapse events"
            className="flex size-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset"
          >
            <ChevronsRight className="size-3.5" />
          </button>
        </div>
      </div>

      <div className="shrink-0 space-y-2 border-b p-2.5">
        <div className="relative">
          <label htmlFor="event-driver-search" className="sr-only">
            Search events by driver
          </label>
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-zinc-500" />
          <input
            id="event-driver-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.stopPropagation()
                setQuery('')
              }
            }}
            placeholder="Search driver…"
            autoComplete="off"
            spellCheck={false}
            className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-7 pr-8 text-xs text-zinc-200 placeholder:text-zinc-600 focus-visible:border-zinc-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear driver search"
              className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
            >
              <X className="size-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <ListFilter className="mr-0.5 size-3 shrink-0 text-zinc-500" />
          {(Object.keys(FILTERS) as Filter[]).map((value) => (
            <Button
              key={value}
              variant={filter === value ? 'secondary' : 'ghost'}
              size="sm"
              className={`h-6 px-2 text-[9px] uppercase tracking-wider ${
                filter === value ? 'text-zinc-100 ring-1 ring-zinc-600' : ''
              }`}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {FILTERS[value]}{' '}
              <span className="telemetry text-zinc-500">
                {value === 'all'
                  ? all.length
                  : // A served penalty is listed with penalties but is not a new one.
                    all.filter(
                      (item) =>
                        item.kind === value &&
                        !(item.kind === 'penalty' && item.raw.kind === 'served'),
                    ).length}
              </span>
            </Button>
          ))}
        </div>

        <div className="flex items-center justify-between">
          <label
            htmlFor="selected-only"
            className={`text-[10px] tracking-wide ${
              selectedDriver ? 'text-zinc-400' : 'text-zinc-600'
            }`}
          >
            Selected driver only
            {selectedDriver ? ` · ${selectedDriver}` : ''}
          </label>
          <Switch
            id="selected-only"
            checked={selectedOnly}
            onCheckedChange={setSelectedOnly}
            disabled={!selectedDriver}
            className="scale-75"
          />
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-1.5 p-2">
          {items.length === 0 && (
            <div className="px-3 py-10 text-center text-[10px] text-zinc-600">
              {search
                ? `No events match “${query.trim()}”.`
                : selectedOnly && !selectedDriver
                  ? 'Select a driver to filter the feed.'
                  : 'No events for this filter.'}
            </div>
          )}
          {items.map((item) => {
            const key = `${item.kind}:${item.id}`
            const active = highlightKey === key
            return (
              <button
                key={key}
                ref={(node) => {
                  if (node) itemRefs.current.set(key, node)
                  else itemRefs.current.delete(key)
                }}
                type="button"
                onClick={() => onSeekEvent(item)}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  event.stopPropagation()
                  const index = items.findIndex(
                    (candidate) => candidate.kind === item.kind && candidate.id === item.id,
                  )
                  const direction = event.key === 'ArrowDown' ? 1 : -1
                  const next = items[(index + direction + items.length) % items.length]
                  if (next) onSeekEvent(next)
                }}
                aria-current={active ? 'true' : undefined}
                className={`group w-full rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset ${
                  active
                    ? 'border-amber-500/40 bg-amber-500/5'
                    : 'border-transparent bg-zinc-900/40 hover:border-zinc-800 hover:bg-zinc-900'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="telemetry text-[10px] text-zinc-500">
                    {formatEventTime(item.time)}
                  </span>
                  <span
                    className={`rounded border px-1 py-0.5 text-[8px] font-semibold uppercase tracking-wider ${
                      BADGES[item.kind].className
                    }`}
                  >
                    {BADGES[item.kind].label}
                  </span>
                  <span className="ml-auto flex items-center gap-1 text-[9px] text-zinc-500">
                    <MapPin className="size-2.5" />
                    L{item.lap}
                  </span>
                </div>

                {item.kind === 'overtake' ? (
                  <div className="mt-1 text-[11px] leading-snug text-zinc-400">
                    <DriverCode
                      code={item.driver}
                      color={drivers.get(item.driver)?.color}
                    />{' '}
                    <span className="telemetry mx-0.5 text-sm font-bold leading-none text-emerald-400">
                      P{item.position}
                    </span>{' '}
                    passed{' '}
                    <DriverCode code={item.other} color={drivers.get(item.other)?.color} /> at{' '}
                    <span className="text-zinc-300">{item.label}</span>
                    <span className="text-zinc-600"> · Lap {item.lap}</span>
                  </div>
                ) : item.kind === 'retirement' ? (
                  <div className="mt-1 text-[11px] leading-snug text-zinc-400">
                    <DriverCode code={item.driver} color={drivers.get(item.driver)?.color} />{' '}
                    <span className="telemetry mx-0.5 text-sm font-bold leading-none text-red-400">OUT</span>{' '}
                    {item.raw.atStart ? 'at the start' : `from P${item.raw.position}`}
                    <span className="text-zinc-600"> · Lap {item.lap}</span>
                  </div>
                ) : item.kind === 'penalty' ? (
                  <div className="mt-1 text-[11px] leading-snug text-zinc-400">
                    <DriverCode code={item.driver} color={drivers.get(item.driver)?.color} />{' '}
                    {item.raw.kind === 'served' && 'served '}
                    <span className="font-semibold text-orange-400">
                      {formatPenalty(item.raw)}
                    </span>
                    <Reason text={item.raw.reason} />
                    <span className="text-zinc-600">
                      {item.raw.afterFlag ? ' · After the flag' : ` · Lap ${item.lap}`}
                    </span>
                  </div>
                ) : item.kind === 'investigation' ? (
                  <div className="mt-1 text-[11px] leading-snug text-zinc-400">
                    {item.raw.drivers.map((code, index) => (
                      <span key={code}>
                        {index > 0 && ' · '}
                        <DriverCode code={code} color={drivers.get(code)?.color} />
                      </span>
                    ))}{' '}
                    <span className="text-zinc-300">{STEWARD_LABELS[item.raw.kind]}</span>
                    <Reason text={item.raw.reason} />
                    <span className="text-zinc-600">
                      {item.raw.afterFlag ? ' · After the flag' : ` · Lap ${item.lap}`}
                    </span>
                  </div>
                ) : item.kind === 'fastest' ? (
                  <div className="mt-1 text-[11px] leading-snug text-zinc-400">
                    <DriverCode code={item.driver} color={drivers.get(item.driver)?.color} />{' '}
                    <span className="telemetry mx-0.5 text-sm font-bold leading-none text-purple-400">
                      {formatLapTime(item.raw.lapTime)}
                    </span>
                    <span className="text-zinc-600"> · Lap {item.lap}</span>
                  </div>
                ) : (
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] leading-snug text-zinc-400">
                    <DriverCode code={item.driver} color={drivers.get(item.driver)?.color} />
                    <span className="ml-0.5 inline-flex items-baseline gap-1">
                      <span
                        className={`telemetry text-sm font-bold leading-none ${
                          item.raw.stopDuration === null ? 'text-zinc-600' : 'text-amber-400'
                        }`}
                      >
                        {formatSeconds(item.raw.stopDuration)}
                      </span>
                      <span className="text-[8px] font-semibold uppercase tracking-wider text-amber-500/70">
                        stop
                      </span>
                    </span>
                    <span className="text-[10px] text-zinc-500">
                      pit lane{' '}
                      <span className="telemetry text-zinc-400">
                        {formatSeconds(item.raw.laneDuration)}
                      </span>
                    </span>
                    {item.raw.sameSet ? (
                      <span className="text-zinc-500">· same tyres</span>
                    ) : (
                      (item.raw.compoundFrom || item.raw.compoundTo) && (
                        <>
                          <span className="text-zinc-600">·</span>
                          <Compound name={item.raw.compoundFrom} />
                          <span className="text-zinc-600">→</span>
                          <Compound name={item.raw.compoundTo} />
                        </>
                      )
                    )}
                    <span className="text-zinc-600">· Lap {item.lap}</span>
                  </div>
                )}
              </button>
            )
          })}
        </div>
      </ScrollArea>
    </div>
  )
}
