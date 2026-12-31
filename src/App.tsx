import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronsLeft, ChevronsRight, Loader2 } from 'lucide-react'
import { EventFeed } from '@/components/EventFeed'
import { Header } from '@/components/Header'
import { LapChart } from '@/components/LapChart'
import type { MapCameraHandle } from '@/components/MapCamera'
import { NoReplayNotice } from '@/components/NoReplayNotice'
import { PlaybackBar } from '@/components/PlaybackBar'
import { RaceViewport } from '@/components/RaceViewport'
import { TimingTower } from '@/components/TimingTower'
import { TyreChart } from '@/components/TyreChart'
import type { CameraMode } from '@/lib/camera'
import {
  indexAt,
  loadRace,
  loadRaces,
  loadScenery,
  raceEvents,
  shareUrl,
  STATUSES,
  statusAt,
} from '@/lib/data'
import { usePlayback, usePlaybackSnapshot } from '@/lib/playback'
import type {
  FeedItem,
  HighlightEvent,
  RaceData,
  ListedRace,
  SceneryData,
  TrackStyle,
} from '@/types'
import type { RefObject } from 'react'

type Chart = 'lap-chart' | 'tyre-chart'
type CentreView = 'track' | Chart

const VIEWS: { id: TrackStyle | Chart; label: string }[] = [
  { id: 'scenic', label: 'Scenic' },
  { id: 'simple', label: 'Simple' },
  { id: 'lap-chart', label: 'Lap chart' },
  { id: 'tyre-chart', label: 'Tyres' },
]

const STYLE_KEY = 'raceview:track-style'

// Storage can be blocked by the browser; the choice then lasts until the page closes.
function loadStyle(): TrackStyle {
  try {
    return localStorage.getItem(STYLE_KEY) === 'simple' ? 'simple' : 'scenic'
  } catch {
    return 'scenic'
  }
}

function saveStyle(style: TrackStyle) {
  try {
    localStorage.setItem(STYLE_KEY, style)
  } catch {
    // Not saved.
  }
}

function isDesktop() {
  return window.matchMedia('(min-width: 1024px)').matches
}

const SHORTCUT_IGNORE =
  'input, textarea, select, a[href], [contenteditable="true"], [role="combobox"], [role="listbox"], [role="slider"], [role="switch"], [role="tab"], [role="menu"], [role="dialog"]'

function ignoresShortcuts(target: EventTarget | null) {
  if (!(target instanceof Element)) return false
  if (target instanceof HTMLElement && target.isContentEditable) return true
  return Boolean(target.closest(SHORTCUT_IGNORE))
}

function ignoresEnter(target: EventTarget | null) {
  if (ignoresShortcuts(target)) return true
  return target instanceof Element && Boolean(target.closest('button, summary'))
}

const HIGHLIGHT_NAMES: Record<Exclude<FeedItem['kind'], 'overtake'>, string> = {
  pit: 'Pit stop',
  retirement: 'Retirement',
  penalty: 'Penalty',
  investigation: 'Investigation',
  fastest: 'Fastest lap',
}

const zoomIn = (camera: MapCameraHandle) => camera.zoom(0.8)
const zoomOut = (camera: MapCameraHandle) => camera.zoom(1.25)

/** What the keys do in the free and top-down views. Plus shares its key with =, and minus with _. */
const CAMERA_KEYS: Record<string, (camera: MapCameraHandle, shift: boolean) => void> = {
  t: (camera, shift) => camera.nextTurn(shift ? -1 : 1),
  '+': zoomIn,
  '=': zoomIn,
  '-': zoomOut,
  _: zoomOut,
  n: (camera) => camera.northUp(),
  home: (camera) => camera.overview(),
}

const MemoViewport = memo(RaceViewport)
const MemoHeader = memo(Header)
const MemoFeed = memo(EventFeed)
const MemoLapChart = memo(LapChart)
const MemoTyreChart = memo(TyreChart)

function FullScreenLoader({ error }: { error?: string | null }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#09090b] px-6">
      <div className="flex max-w-md flex-col items-center text-center">
        <div className="mb-4 flex size-10 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950">
          {error ? (
            <span className="text-lg text-red-400">!</span>
          ) : (
            <Loader2 className="size-4 animate-spin text-zinc-400" />
          )}
        </div>
        <div className="text-[11px] font-semibold tracking-[0.24em] text-zinc-200">
          RACEVIEW
        </div>
        <div className="mt-2 text-xs text-zinc-500">
          {error ?? 'Loading static race data…'}
        </div>
        {error && (
          <pre className="mt-3 max-w-full overflow-x-auto rounded border border-zinc-800 bg-zinc-950 p-2 text-[10px] text-zinc-500">
            python scripts/export_race_data.py --year 2024 --races "Bahrain,Monaco,Spa"
          </pre>
        )}
      </div>
    </div>
  )
}

type CollapsedSidebarProps = {
  label: string
  side: 'left' | 'right'
  onExpand: () => void
  buttonRef: RefObject<HTMLButtonElement | null>
}

function CollapsedSidebar({ label, side, onExpand, buttonRef }: CollapsedSidebarProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onExpand}
      aria-label={`Expand ${label.toLowerCase()}`}
      aria-expanded={false}
      title={`Expand ${label.toLowerCase()}`}
      className="flex h-10 w-full items-center justify-between gap-2 px-3 text-[9px] font-medium uppercase tracking-[0.16em] text-zinc-500 hover:bg-zinc-900 hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset lg:h-full lg:flex-col lg:justify-between lg:px-0 lg:py-3"
    >
      <span className="lg:[writing-mode:vertical-rl]">{label}</span>
      {side === 'left' ? (
        <ChevronsRight className="size-4 shrink-0" />
      ) : (
        <ChevronsLeft className="size-4 shrink-0" />
      )}
    </button>
  )
}

export default function App() {
  const store = usePlayback()
  const snapshot = usePlaybackSnapshot()
  const [races, setRaces] = useState<ListedRace[]>([])
  const [raceId, setRaceId] = useState('')
  const [linkedWithoutReplay, setLinkedWithoutReplay] = useState<ListedRace | null>(null)
  const [race, setRace] = useState<RaceData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedDriver, setSelectedDriver] = useState<string | null>(null)
  const [cameraMode, setCameraMode] = useState<CameraMode>('free')
  const [view, setView] = useState<CentreView>('track')
  const [chosenStyle, setChosenStyle] = useState(loadStyle)
  const [scenery, setScenery] = useState<SceneryData | null>(null)
  const [drawnRace, setDrawnRace] = useState('')
  const [highlight, setHighlight] = useState<HighlightEvent | null>(null)
  const [timingOpen, setTimingOpen] = useState(isDesktop)
  const [eventsOpen, setEventsOpen] = useState(isDesktop)
  const mapCamera = useRef<MapCameraHandle>(null)
  const previousCamera = useRef<CameraMode>('free')
  const timingToggleRef = useRef<HTMLButtonElement>(null)
  const eventsToggleRef = useRef<HTMLButtonElement>(null)

  const toggleTiming = useCallback(() => {
    const next = !timingOpen
    setTimingOpen(next)
    if (next && !isDesktop()) setEventsOpen(false)
    requestAnimationFrame(() => timingToggleRef.current?.focus())
  }, [timingOpen])

  const toggleEvents = useCallback(() => {
    const next = !eventsOpen
    setEventsOpen(next)
    if (next && !isDesktop()) setTimingOpen(false)
    requestAnimationFrame(() => eventsToggleRef.current?.focus())
  }, [eventsOpen])

  const toggleFollow = useCallback(() => {
    if (cameraMode === 'follow') {
      setCameraMode(previousCamera.current)
      return
    }
    previousCamera.current = cameraMode
    setCameraMode('follow')
  }, [cameraMode])

  useEffect(() => {
    let alive = true
    loadRaces()
      .then((items) => {
        if (!alive) return
        const playable = items.filter((item) => !item.noReplay)
        if (playable.length === 0) {
          setError('No races found in public/data/races.json')
          setLoading(false)
          return
        }
        setRaces(items)
        const latest = playable.reduce((newest, item) =>
          item.year > newest.year || (item.year === newest.year && item.round > newest.round)
            ? item
            : newest,
        )
        const linkedId = new URLSearchParams(window.location.search).get('race')
        const first = playable.find((item) => item.id === linkedId) ?? latest
        setLinkedWithoutReplay(items.find((item) => item.id === linkedId && item.noReplay) ?? null)
        setRaceId((current) => current || first.id)
      })
      .catch((reason: unknown) => {
        if (!alive) return
        setError(reason instanceof Error ? reason.message : String(reason))
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  const trackStyle = scenery ? chosenStyle : 'simple'

  useEffect(() => {
    const meta = races.find((item) => item.id === raceId)
    if (!meta || meta.noReplay) return
    let alive = true
    setLoading(true)
    setError(null)
    // Together, so the bare track never shows before its scenery.
    Promise.all([loadRace(meta.file), loadScenery(meta)])
      .then(([data, surroundings]) => {
        if (!alive) return
        setRace(data)
        setScenery(surroundings)
        store.reset(data.time.duration)
        // A link's time and driver only mean something in the race it names.
        const link = new URLSearchParams(window.location.search)
        const linkApplies = (link.get('race') ?? data.meta.id) === data.meta.id
        const time = Number(link.get('t'))
        if (linkApplies && time > 0 && time <= data.time.duration) store.seek(time)
        const code = linkApplies ? link.get('driver') : null
        setSelectedDriver(data.drivers.some((driver) => driver.code === code) ? code : null)
        setHighlight(null)
        setLoading(false)
        document.title = `${data.meta.name} · RaceView`
      })
      .catch((reason: unknown) => {
        if (!alive) return
        setError(reason instanceof Error ? reason.message : String(reason))
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [raceId, races, store])

  useEffect(() => {
    if (!race) return
    // Safari throws after 100 replaceState calls in a few seconds, which a held arrow key can reach.
    const timer = setTimeout(
      () => window.history.replaceState(null, '', shareUrl(race.meta.id, selectedDriver)),
      200,
    )
    return () => clearTimeout(timer)
  }, [race, selectedDriver])

  // Clicking a driver follows them; clicking the selected driver again leaves follow.
  const handleClickDriver = useCallback(
    (code: string) => {
      if (cameraMode === 'follow' && code === selectedDriver) {
        setSelectedDriver(null)
        toggleFollow()
        return
      }
      setSelectedDriver(code)
      if (cameraMode !== 'follow') toggleFollow()
    },
    [selectedDriver, cameraMode, toggleFollow],
  )

  const handleCameraChange = useCallback(
    (mode: CameraMode) => {
      // The button of the view already on the screen brings back the whole circuit.
      if (mode === cameraMode && view === 'track') mapCamera.current?.overview()
      if (mode === 'follow' && cameraMode !== 'follow') previousCamera.current = cameraMode
      setCameraMode(mode)
      setView('track')
    },
    [cameraMode, view],
  )

  const handleViewChange = useCallback((id: TrackStyle | Chart) => {
    if (id === 'lap-chart' || id === 'tyre-chart') {
      setView(id)
      return
    }
    setView('track')
    setChosenStyle(id)
    saveStyle(id)
  }, [])

  // The charts have no camera, so a click only selects. Phones have no Escape: a second click clears.
  const handleClickInChart = useCallback(
    (code: string) => {
      if (code !== selectedDriver) {
        setSelectedDriver(code)
        return
      }
      setSelectedDriver(null)
      if (cameraMode === 'follow') toggleFollow()
    },
    [selectedDriver, cameraMode, toggleFollow],
  )

  const handleSeek = useCallback((time: number) => store.seek(time), [store])

  const handleRaceChange = useCallback((id: string) => {
    setRaceId(id)
    setLinkedWithoutReplay(null)
  }, [])

  const handleSeekEvent = useCallback(
    (item: FeedItem) => {
      store.pause()
      // The timing feed usually records an overtake seconds after the cars pass on track.
      store.seek(item.time - (item.kind === 'overtake' ? 15 : 3))
      setSelectedDriver(item.driver)
      // Each feed kind carries its own raw event, so the pair is always consistent.
      setHighlight({ kind: item.kind, event: item.raw } as HighlightEvent)
    },
    [store],
  )

  const events = useMemo(() => (race ? raceEvents(race) : []), [race])

  useEffect(() => {
    if (!race) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (ignoresShortcuts(event.target)) return

      if (event.key === 'Enter') {
        if (!ignoresEnter(event.target) && !event.repeat) {
          event.preventDefault()
          toggleFollow()
        }
        return
      }

      if (event.key === ' ') {
        event.preventDefault()
        if (!event.repeat) store.toggle()
        return
      }

      // With a modifier these belong to the browser, such as its own zoom.
      if (view === 'track' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const move = CAMERA_KEYS[event.key.toLowerCase()]
        if (move && mapCamera.current) {
          event.preventDefault()
          move(mapCamera.current, event.shiftKey)
          return
        }
      }

      if (
        event.key !== 'ArrowUp' &&
        event.key !== 'ArrowDown' &&
        event.key !== 'ArrowLeft' &&
        event.key !== 'ArrowRight'
      ) {
        if (event.key === 'Escape') {
          setSelectedDriver(null)
          setHighlight(null)
          if (cameraMode === 'follow') toggleFollow()
        }
        return
      }

      event.preventDefault()

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const index = Math.max(
          0,
          Math.min(race.time.count - 1, Math.floor(store.time / race.time.step)),
        )
        const order = [...race.drivers].sort((a, b) => a.pos[index] - b.pos[index])
        const current = order.findIndex((driver) => driver.code === selectedDriver)
        const direction = event.key === 'ArrowDown' ? 1 : -1
        const next =
          current < 0
            ? direction > 0
              ? 0
              : order.length - 1
            : (current + direction + order.length) % order.length
        setSelectedDriver(order[next].code)
        return
      }

      if (events.length === 0) return
      const direction = event.key === 'ArrowRight' ? 1 : -1
      const current = highlight
        ? events.findIndex(
            (item) => item.kind === highlight.kind && item.id === highlight.event.id,
          )
        : -1
      let next = -1
      if (current >= 0) {
        next = (current + direction + events.length) % events.length
      } else if (direction > 0) {
        next = events.findIndex((item) => item.time >= store.time)
        if (next < 0) next = 0
      } else {
        for (let index = events.length - 1; index >= 0; index -= 1) {
          if (events[index].time <= store.time) {
            next = index
            break
          }
        }
        if (next < 0) next = events.length - 1
      }
      const item = events[next]
      if (item) handleSeekEvent(item)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [race, store, selectedDriver, cameraMode, view, highlight, events, handleSeekEvent, toggleFollow])

  const status = useMemo(() => (race ? statusAt(race, snapshot.time) : 1), [race, snapshot.time])
  const current = view === 'track' ? trackStyle : view
  // Building the scene takes a moment too. The charts cover the track, so they need not wait.
  const waiting = loading || (view === 'track' && drawnRace !== race?.meta.id)
  const highlightKey = highlight ? `${highlight.kind}:${highlight.event.id}` : null

  if (!race) {
    return <FullScreenLoader error={error} />
  }

  const index = indexAt(snapshot.time, race.time.step, race.time.count)

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#09090b] text-zinc-100">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:border focus:border-zinc-700 focus:bg-zinc-100 focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-zinc-950"
      >
        Skip to content
      </a>
      <div
        data-testid="a11y-status"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {`${(STATUSES[status] ?? STATUSES[1]).label}. `}
        {selectedDriver ? `Driver ${selectedDriver} selected. ` : 'No driver selected. '}
        {highlight
          ? highlight.kind === 'overtake'
            ? `Overtake on lap ${highlight.event.lap} at ${highlight.event.locationLabel}.`
            : `${HIGHLIGHT_NAMES[highlight.kind]} on lap ${highlight.event.lap}.`
          : ''}
      </div>

      <MemoHeader
        races={races}
        raceId={raceId}
        status={status}
        cameraMode={cameraMode}
        onRaceChange={handleRaceChange}
        onCameraChange={handleCameraChange}
      />
      <NoReplayNotice race={linkedWithoutReplay} onDismiss={() => setLinkedWithoutReplay(null)} />

      <main
        id="main"
        tabIndex={-1}
        aria-label="Race replay"
        style={{
          gridTemplateColumns: `${
            timingOpen ? 'clamp(280px, 22vw, 320px)' : '44px'
          } minmax(0, 1fr) ${eventsOpen ? 'clamp(320px, 26vw, 380px)' : '44px'}`,
        }}
        className="flex min-h-0 flex-1 flex-col outline-none focus-visible:ring-2 focus-visible:ring-zinc-500 focus-visible:ring-inset lg:grid lg:grid-rows-[minmax(0,1fr)]"
      >
        <section className="order-1 flex min-h-[30dvh] flex-1 flex-col lg:col-start-2 lg:row-start-1 lg:min-h-0">
          <div className="flex shrink-0 justify-center border-b px-3 py-2">
            <div role="group" aria-label="View" className="flex rounded border border-zinc-800">
              {VIEWS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={current === id}
                  disabled={id === 'scenic' && !scenery}
                  title={id === 'scenic' && !scenery ? 'No scenery for this circuit yet' : undefined}
                  onClick={() => handleViewChange(id)}
                  className={`h-8 rounded-[3px] px-3 text-[9px] font-medium uppercase tracking-wider focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset disabled:opacity-40 lg:h-6 ${
                    current === id ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="relative min-h-0 flex-1">
            <MemoViewport
              race={race}
              store={store}
              selectedDriver={selectedDriver}
              cameraMode={cameraMode}
              mapCamera={mapCamera}
              highlight={highlight}
              status={status}
              visible={view === 'track'}
              scenery={scenery}
              trackStyle={trackStyle}
              onClickDriver={handleClickDriver}
              onDrawn={setDrawnRace}
            />
            {view === 'lap-chart' && (
              <MemoLapChart
                race={race}
                index={index}
                selectedDriver={selectedDriver}
                onClickDriver={handleClickInChart}
                onSeek={handleSeek}
              />
            )}
            {view === 'tyre-chart' && (
              <MemoTyreChart
                race={race}
                index={index}
                selectedDriver={selectedDriver}
                onClickDriver={handleClickInChart}
                onSeek={handleSeek}
              />
            )}
            {(waiting || error) && (
              <div
                data-testid="loading"
                className="absolute inset-0 z-50 flex items-center justify-center bg-[#09090b]"
              >
                <div className="flex flex-col items-center rounded-lg border border-zinc-800 bg-zinc-950 px-5 py-4 text-center">
                  {!error && <Loader2 className="mb-3 size-4 animate-spin text-zinc-400" />}
                  <div className="text-[10px] uppercase tracking-[0.2em] text-zinc-500">
                    {error ? 'Race data' : 'Loading race'}
                  </div>
                  <div className="mt-1 max-w-[320px] text-xs text-zinc-300">
                    {error ?? races.find((item) => item.id === raceId)?.name}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        <aside
          aria-label="Live timing"
          className={`order-2 flex min-h-0 flex-col border-t bg-zinc-950/50 lg:col-start-1 lg:row-start-1 lg:border-r lg:border-t-0 ${
            timingOpen ? 'h-[45dvh] lg:h-auto' : 'h-auto shrink-0'
          }`}
        >
          {timingOpen ? (
            <TimingTower
              race={race}
              time={snapshot.time}
              selectedDriver={selectedDriver}
              onClickDriver={handleClickDriver}
              onSelectDriver={setSelectedDriver}
              onCollapse={toggleTiming}
              collapseButtonRef={timingToggleRef}
            />
          ) : (
            <CollapsedSidebar
              label="Live timing"
              side="left"
              onExpand={toggleTiming}
              buttonRef={timingToggleRef}
            />
          )}
        </aside>

        <aside
          aria-label="Events"
          className={`order-3 flex min-h-0 flex-col border-t bg-zinc-950/50 lg:col-start-3 lg:row-start-1 lg:border-l lg:border-t-0 ${
            eventsOpen ? 'h-[45dvh] lg:h-auto' : 'h-auto shrink-0'
          }`}
        >
          {eventsOpen ? (
            <MemoFeed
              key={race.meta.id}
              race={race}
              selectedDriver={selectedDriver}
              highlightKey={highlightKey}
              onSeekEvent={handleSeekEvent}
              onCollapse={toggleEvents}
              collapseButtonRef={eventsToggleRef}
            />
          ) : (
            <CollapsedSidebar
              label="Events"
              side="right"
              onExpand={toggleEvents}
              buttonRef={eventsToggleRef}
            />
          )}
        </aside>
      </main>

      <PlaybackBar
        race={race}
        store={store}
        snapshot={snapshot}
        selectedDriver={selectedDriver}
      />
    </div>
  )
}
