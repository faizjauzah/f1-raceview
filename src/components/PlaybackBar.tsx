import { useEffect, useState } from 'react'
import { Link, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { formatClock, indexAt, shareUrl, STATUSES } from '@/lib/data'
import type { PlaybackSnapshot, PlaybackStore } from '@/lib/playback'
import type { RaceData } from '@/types'

type PlaybackBarProps = {
  race: RaceData
  store: PlaybackStore
  snapshot: PlaybackSnapshot
  selectedDriver: string | null
}

export function PlaybackBar({ race, store, snapshot, selectedDriver }: PlaybackBarProps) {
  const [copyResult, setCopyResult] = useState('')

  useEffect(() => {
    if (!copyResult) return
    const timer = setTimeout(() => setCopyResult(''), 2000)
    return () => clearTimeout(timer)
  }, [copyResult])

  const copyLink = async () => {
    // Cleared first, so a second copy is announced again.
    setCopyResult('')
    try {
      await navigator.clipboard.writeText(shareUrl(race.meta.id, selectedDriver, store.time))
      setCopyResult('Link copied')
    } catch {
      // Permission denied, or no clipboard at all on a plain http page.
      setCopyResult('Copy failed')
    }
  }

  const duration = race.time.duration
  const index = indexAt(snapshot.time, race.time.step, race.time.count)
  const leader =
    race.drivers.find((driver) => driver.pos[index] === 1) ??
    [...race.drivers].sort((a, b) => a.pos[index] - b.pos[index])[0]
  const lap = leader?.lap[index] ?? 1
  const percent = (value: number) => `${Math.max(0, Math.min(100, (value / duration) * 100))}%`

  return (
    <div
      data-testid="playback-bar"
      className="sticky bottom-0 z-30 shrink-0 border-t bg-zinc-950/80 px-3 py-2 backdrop-blur sm:px-5 sm:py-3"
    >
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-x-2 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-4 sm:gap-y-3">
        <div className="col-start-1 row-start-1 sm:w-[120px]">
          <div className="text-[9px] uppercase tracking-[0.18em] text-zinc-600">Lap</div>
          <div className="telemetry text-sm text-zinc-200">
            {lap}
            <span className="text-zinc-600"> / {race.meta.totalLaps}</span>
          </div>
        </div>

        <div className="col-start-1 row-start-3 sm:w-[120px]">
          <div className="text-[9px] uppercase tracking-[0.18em] text-zinc-600">Race time</div>
          <div className="telemetry text-sm text-zinc-200">{formatClock(snapshot.time)}</div>
        </div>

        <div className="col-start-2 row-start-3 flex items-center gap-2 justify-self-center">
          <Button
            variant="outline"
            size="icon"
            className="size-11 border-zinc-800 bg-zinc-950"
            onClick={() => store.step(-5)}
            aria-label="Step backward 5 seconds"
          >
            <SkipBack className="size-4" />
          </Button>
          <Button
            size="icon"
            className="size-12 rounded-full"
            onClick={() => store.toggle()}
            aria-label={snapshot.playing ? 'Pause replay' : 'Play replay'}
            aria-keyshortcuts="Space"
          >
            {snapshot.playing ? <Pause className="size-5" /> : <Play className="size-5 pl-0.5" />}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-11 border-zinc-800 bg-zinc-950"
            onClick={() => store.step(5)}
            aria-label="Step forward 5 seconds"
          >
            <SkipForward className="size-4" />
          </Button>
        </div>

        <div className="relative col-span-3 row-start-2 w-full pt-1.5 sm:w-auto sm:min-w-[260px] sm:flex-1">
          <div className="pointer-events-none absolute inset-x-1 top-0 h-3 overflow-hidden rounded-sm">
            {race.status
              .filter((interval) => interval.status !== 1)
              .map((interval, position) => (
                <div
                  key={`status-${position}`}
                  className={`absolute inset-y-0 ${(STATUSES[interval.status] ?? STATUSES[1]).band}`}
                  style={{
                    left: percent(interval.start),
                    width: `${((interval.end - interval.start) / duration) * 100}%`,
                  }}
                />
              ))}
            {race.overtakes.map((event) => (
              <div
                key={`overtake-${event.id}`}
                className="absolute bottom-0 h-2 w-px bg-zinc-500/80"
                style={{ left: percent(event.raceTime) }}
              />
            ))}
            {race.pits.map((event) => (
              <div
                key={`pit-${event.id}`}
                className="absolute top-0 h-2 w-px bg-amber-500/80"
                style={{ left: percent(event.raceTime) }}
              />
            ))}
            {race.retirements.map((event) => (
              <div
                key={`retirement-${event.id}`}
                className="absolute top-0 h-2 w-px bg-red-500/80"
                style={{ left: percent(event.raceTime) }}
              />
            ))}
          </div>
          <Slider
            value={[snapshot.time]}
            min={0}
            max={duration}
            step={0.5}
            onValueChange={(value) => {
              if (Array.isArray(value)) store.seek(value[0])
              else if (typeof value === 'number') store.seek(value)
            }}
            aria-label="Race timeline"
            className="py-2"
          />
        </div>

        <div className="col-start-3 row-start-3 flex items-center gap-2 justify-self-end">
          <span className="hidden text-[9px] uppercase tracking-[0.18em] text-zinc-600 sm:block">
            Speed
          </span>
          <Select
            value={String(snapshot.speed)}
            onValueChange={(value) => {
              if (value) store.setSpeed(Number(value))
            }}
          >
            <SelectTrigger
              className="h-10 w-[84px] border-zinc-800 bg-zinc-950 text-sm"
              aria-label="Playback speed"
            >
              <span className="telemetry">{snapshot.speed}×</span>
            </SelectTrigger>
            <SelectContent>
              {[1, 2, 5, 10, 20].map((speed) => (
                <SelectItem key={speed} value={String(speed)} className="text-xs">
                  {speed}×
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="col-span-2 col-start-2 row-start-1 justify-self-end">
          <Button
            variant="outline"
            className="h-10 w-[116px] border-zinc-800 bg-zinc-950 text-xs"
            onClick={copyLink}
            aria-label="Copy link"
          >
            <Link className="size-3.5" />
            {copyResult || 'Copy link'}
          </Button>
          <span role="status" className="sr-only">
            {copyResult}
          </span>
        </div>
      </div>
    </div>
  )
}
