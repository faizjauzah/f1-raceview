import { useMemo } from 'react'
import { Combobox } from '@base-ui/react/combobox'
import { CheckIcon, ChevronDownIcon, Search, TriangleAlert } from 'lucide-react'
import { NO_REPLAY_REASONS } from '@/lib/data'
import { matchesRace } from '@/lib/raceSearch'
import type { ListedRace } from '@/types'

type Season = { value: number; items: ListedRace[] }

type RacePickerProps = {
  races: ListedRace[]
  raceId: string
  onRaceChange: (id: string) => void
}

function RaceOption({ race }: { race: ListedRace }) {
  return (
    <Combobox.Item
      value={race}
      disabled={Boolean(race.noReplay)}
      className="relative flex min-h-11 cursor-default flex-col justify-center rounded-md py-1.5 pl-3 pr-8 text-sm outline-hidden select-none data-disabled:text-zinc-500 data-highlighted:bg-accent sm:min-h-0 sm:py-1 sm:pl-1.5 sm:text-xs"
    >
      <span className="flex items-center gap-2">
        {race.year} · {race.name}
        {!race.noReplay && race.warnings?.length ? (
          <>
            <TriangleAlert aria-hidden className="size-3 shrink-0 text-amber-400" />
            <span className="sr-only">(data warning)</span>
          </>
        ) : null}
      </span>
      <span className="text-[11px] leading-snug text-zinc-500 sm:text-[10px]">
        Round {race.round} · {race.circuitName}
      </span>
      {race.noReplay ? (
        <span className="text-[11px] leading-snug sm:text-[10px]">
          No replay: {NO_REPLAY_REASONS[race.noReplay]}
        </span>
      ) : null}
      <Combobox.ItemIndicator className="absolute right-2 top-1/2 -translate-y-1/2">
        <CheckIcon aria-hidden className="size-4" />
      </Combobox.ItemIndicator>
    </Combobox.Item>
  )
}

/** The list of races by season, newest first, with a search field above it. */
export function RacePicker({ races, raceId, onRaceChange }: RacePickerProps) {
  const seasons = useMemo(() => {
    const byYear = new Map<number, ListedRace[]>()
    for (const race of [...races].sort((a, b) => b.year - a.year || b.round - a.round)) {
      byYear.set(race.year, [...(byYear.get(race.year) ?? []), race])
    }
    return [...byYear].map(([value, items]): Season => ({ value, items }))
  }, [races])
  const selected = races.find((race) => race.id === raceId) ?? null

  return (
    <Combobox.Root<ListedRace>
      items={seasons}
      value={selected}
      onValueChange={(race) => {
        if (race) onRaceChange(race.id)
      }}
      itemToStringLabel={(race) => `${race.year} · ${race.name}`}
      isItemEqualToValue={(a, b) => a.id === b.id}
      filter={matchesRace}
      autoHighlight
    >
      <Combobox.Trigger
        aria-label="Select race"
        className="flex h-8 w-[124px] items-center justify-between gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 py-2 pl-2.5 pr-2 text-xs outline-none select-none hover:bg-input/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-[250px]"
      >
        <span className="truncate">
          {selected ? `${selected.year} · ${selected.name}` : 'Select race'}
        </span>
        <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align="start" collisionPadding={8} className="isolate z-50">
          <Combobox.Popup
            data-slot="race-popup"
            aria-label="Races"
            className="flex max-h-(--available-height) w-[calc(100vw-1rem)] origin-(--transform-origin) flex-col overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 sm:w-[300px]"
          >
            <div className="flex shrink-0 items-center gap-2 border-b border-zinc-800 px-3 sm:px-2.5">
              <Search aria-hidden className="size-3.5 shrink-0 text-zinc-500" />
              {/* 16 px on phones: Safari zooms in on a field with smaller text. */}
              <Combobox.Input
                aria-label="Search races"
                placeholder="Search races…"
                className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-zinc-500 sm:h-9 sm:text-xs"
              />
            </div>
            <Combobox.Empty>
              <div className="px-3 py-6 text-center text-xs text-zinc-500">No races found</div>
            </Combobox.Empty>
            <Combobox.List className="min-h-0 overflow-y-auto overscroll-contain data-empty:hidden">
              {(season: Season) => (
                <Combobox.Group key={season.value} items={season.items} className="p-1">
                  <Combobox.GroupLabel className="px-3 py-1 text-xs text-muted-foreground sm:px-1.5">
                    {season.value}
                  </Combobox.GroupLabel>
                  <Combobox.Collection>
                    {(race: ListedRace) => <RaceOption key={race.id} race={race} />}
                  </Combobox.Collection>
                </Combobox.Group>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
