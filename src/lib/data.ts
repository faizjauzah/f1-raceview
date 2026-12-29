import type {
  DriverData,
  FeedItem,
  ListedRace,
  NoReplayReason,
  RaceData,
  RaceMeta,
  Retirement,
  SceneryData,
  StewardEntry,
} from '@/types'

const BASE = import.meta.env.BASE_URL
const raceCache = new Map<string, Promise<RaceData>>()
const sceneryCache = new Map<string, Promise<SceneryData | null>>()
/** The circuits that have scenery. */
let sceneryIndex: Promise<string[]> | undefined

export const NO_REPLAY_REASONS: Record<NoReplayReason, string> = {
  'positions-early': 'the source has no car positions after the first minutes',
  'positions-late': 'the source has no car positions up to the finish',
  'lap-times': 'the source has no lap times for the whole race',
}

export async function loadRaces(): Promise<ListedRace[]> {
  const response = await fetch(`${BASE}data/races.json`)
  if (!response.ok) throw new Error(`Could not load races.json (${response.status})`)
  return response.json()
}

export function loadRace(file: string): Promise<RaceData> {
  const cached = raceCache.get(file)
  if (cached) return cached
  const request = fetch(`${BASE}data/${file}`)
    .then(async (response) => {
      if (!response.ok) throw new Error(`Could not load ${file} (${response.status})`)
      return withRetirements((await response.json()) as Omit<RaceData, 'retirements'>)
    })
    .catch((reason: unknown) => {
      raceCache.delete(file)
      throw reason
    })
  raceCache.set(file, request)
  return request
}

async function loadSceneryIndex(): Promise<string[]> {
  const response = await fetch(`${BASE}scenery/index.json`)
  if (!response.ok) throw new Error(`Could not load the scenery list (${response.status})`)
  return response.json()
}

async function fetchScenery(id: string): Promise<SceneryData | null> {
  sceneryIndex ??= loadSceneryIndex()
  if (!(await sceneryIndex).includes(id)) return null
  const response = await fetch(`${BASE}scenery/${id}.json`)
  if (!response.ok) throw new Error(`Could not load the scenery of ${id} (${response.status})`)
  return response.json()
}

/**
 * What stands around a race's circuit, or null when there is none. Scenery is an extra: when it
 * cannot load, the replay goes on with the bare track. All races of a circuit share one file.
 */
export function loadScenery(meta: RaceMeta): Promise<SceneryData | null> {
  const id = meta.circuitName.toLowerCase().replaceAll(' ', '-')
  const cached = sceneryCache.get(id)
  if (cached) return cached
  const request = fetchScenery(id).catch(() => {
    // Forgotten, so opening the circuit again tries again.
    sceneryIndex = undefined
    sceneryCache.delete(id)
    return null
  })
  sceneryCache.set(id, request)
  return request
}

/**
 * The second a DNF's car stops for good, or null when it is still moving at the
 * end of the data. Later movement only counts as driving with car speed behind
 * it, so a recovered car stays retired. Positions are in 1/10 m.
 */
function findStop(driver: DriverData) {
  const end = driver.x.length - 1
  const moved = (from: number, to: number) =>
    Math.hypot(driver.x[to] - driver.x[from], driver.y[to] - driver.y[from]) / 10
  const start = Math.ceil(driver.last)
  let from = start
  for (let i = end - 10; i >= start; i -= 1) {
    const speed = driver.speed?.[i] ?? 0
    // A speed that never changes is a frozen feed, not driving.
    if (speed > 30 && speed !== driver.speed?.[i + 10] && moved(i, i + 10) > 50) {
      from = i + 1
      break
    }
  }
  for (let i = from; i + 15 <= end; i += 1) {
    if (moved(i, i + 15) < 5) return i
  }
  return null
}

/** Adds each DNF's retirement and keeps its car in the replay until then. */
function withRetirements(race: Omit<RaceData, 'retirements'>): RaceData {
  const retirements: Retirement[] = []
  const drivers = race.drivers.map((driver) => {
    if (!driver.dnf) return driver
    const raceTime = findStop(driver) ?? driver.last
    const index = Math.floor(raceTime)
    retirements.push({
      id: driver.code,
      driver: driver.code,
      lap: driver.lap[index],
      raceTime,
      position: driver.pos[Math.floor(driver.last)],
      atStart: raceTime === 0,
      x: driver.x[index],
      y: driver.y[index],
      z: driver.z[index],
    })
    return { ...driver, last: raceTime }
  })
  return { ...race, drivers, retirements }
}

export function sampleDriver(driver: DriverData, time: number, step: number) {
  const last = driver.x.length - 1
  const raw = time / step
  const index = Math.max(0, Math.min(last, Math.floor(raw)))
  const next = Math.min(last, index + 1)
  const fraction = Math.max(0, Math.min(1, raw - index))
  const mix = (a: number, b: number) => a + (b - a) * fraction
  return {
    index,
    x: mix(driver.x[index], driver.x[next]),
    y: mix(driver.y[index], driver.y[next]),
    z: mix(driver.z[index], driver.z[next]),
  }
}

export function indexAt(time: number, step: number, count: number) {
  return Math.max(0, Math.min(count - 1, Math.floor(time / step)))
}

export function statusAt(race: RaceData, time: number) {
  for (const interval of race.status) {
    if (time >= interval.start && time < interval.end) return interval.status
  }
  return 1
}

export function raceEvents(race: RaceData): FeedItem[] {
  return [
    ...race.overtakes.map((event) => ({
      kind: 'overtake' as const,
      id: event.id,
      time: event.raceTime,
      lap: event.lap,
      driver: event.overtakingDriver,
      other: event.overtakenDriver,
      label: event.locationLabel,
      position: event.newPosition,
      raw: event,
    })),
    ...race.pits.map((event) => ({
      kind: 'pit' as const,
      id: event.id,
      time: event.raceTime,
      lap: event.lap,
      driver: event.driver,
      raw: event,
    })),
    ...race.retirements.map((event) => ({
      kind: 'retirement' as const,
      id: event.id,
      time: event.raceTime,
      lap: event.lap,
      driver: event.driver,
      raw: event,
    })),
    ...race.stewards.map((event) => ({
      kind:
        event.kind === 'penalty' || event.kind === 'served'
          ? ('penalty' as const)
          : ('investigation' as const),
      id: event.id,
      time: event.raceTime,
      lap: event.lap,
      driver: event.drivers[0],
      raw: event,
    })),
    ...race.fastestLaps.map((event) => ({
      kind: 'fastest' as const,
      id: event.id,
      time: event.raceTime,
      lap: event.lap,
      driver: event.driver,
      raw: event,
    })),
  ].sort((a, b) => a.time - b.time)
}

/** Every driver an event names, for search and the selected-driver filter. */
export function eventDrivers(item: FeedItem) {
  if (item.kind === 'overtake') return [item.driver, item.other]
  if (item.kind === 'penalty' || item.kind === 'investigation') return item.raw.drivers
  return [item.driver]
}

export function isActive(driver: DriverData, time: number) {
  return time >= driver.first && time <= driver.last
}

/** True only once the car has retired, so the replay does not reveal it early. */
export function isOut(driver: DriverData, time: number) {
  return time > driver.last
}

/** A pit stop's race time is the pit exit, so the stop covers the time before it. */
export function isInPit(race: RaceData, code: string, time: number) {
  return race.pits.some(
    (pit) =>
      pit.driver === code &&
      time <= pit.raceTime &&
      time >= pit.raceTime - (pit.laneDuration ?? 0),
  )
}

/** Seconds before and after the pit lane that belong to its ways in and out. */
const PIT_LEAD = 18

/** Whether the driver is in the pit lane, or on the way in or out. */
export function isPitting(race: RaceData, code: string, time: number) {
  return race.pits.some(
    (pit) =>
      pit.driver === code &&
      pit.laneDuration !== null &&
      time <= pit.raceTime + PIT_LEAD &&
      time >= pit.raceTime - pit.laneDuration - PIT_LEAD,
  )
}

/** A link to a race, with the driver and the playback time in whole seconds when given. */
export function shareUrl(raceId: string, driver: string | null, time?: number) {
  const params = new URLSearchParams({ race: raceId })
  if (time !== undefined) params.set('t', String(Math.floor(time)))
  if (driver) params.set('driver', driver)
  return `${window.location.origin}${window.location.pathname}?${params}`
}

export function formatClock(seconds: number) {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  return [hours, minutes, secs].map((part) => String(part).padStart(2, '0')).join(':')
}

export function formatEventTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

/** A pit duration as `2.7s`, or `—` when the feed does not know it. */
export function formatSeconds(seconds: number | null) {
  return seconds === null ? '—' : `${seconds.toFixed(1)}s`
}

/** A lap time as `1:32.345`; never a race clock value. */
export function formatLapTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${(seconds - minutes * 60).toFixed(3).padStart(6, '0')}`
}

/** A steward's penalty as `5s time penalty`, `drive-through` or `10s stop-go`. */
export function formatPenalty(event: StewardEntry) {
  const seconds = event.seconds === null ? '' : `${event.seconds}s `
  if (event.penalty === 'time') return `${seconds}time penalty`
  if (event.penalty === 'stop-go') return `${seconds}stop-go`
  return 'drive-through'
}

export const STEWARD_LABELS: Record<StewardEntry['kind'], string> = {
  penalty: 'Penalty',
  served: 'Penalty served',
  investigation: 'Under investigation',
  'no-further-investigation': 'No further investigation',
  'after-race': 'Investigated after the race',
}

export const TYRES: Record<number, { short: string; label: string; className: string }> = {
  0: { short: '?', label: 'Unknown', className: 'border-zinc-700 text-zinc-500' },
  1: { short: 'S', label: 'Soft', className: 'border-red-500/50 text-red-400' },
  2: { short: 'M', label: 'Medium', className: 'border-yellow-500/50 text-yellow-300' },
  3: { short: 'H', label: 'Hard', className: 'border-zinc-200/50 text-zinc-100' },
  4: { short: 'I', label: 'Intermediate', className: 'border-emerald-500/50 text-emerald-400' },
  5: { short: 'W', label: 'Wet', className: 'border-sky-500/50 text-sky-400' },
}

export const STATUSES: Record<
  number,
  { label: string; short: string; dot: string; className: string; band: string }
> = {
  1: {
    label: 'GREEN FLAG',
    short: 'GREEN',
    dot: 'bg-emerald-400',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    band: 'bg-emerald-500/40',
  },
  2: {
    label: 'YELLOW FLAG',
    short: 'YELLOW',
    dot: 'bg-yellow-400',
    className: 'border-yellow-500/30 bg-yellow-500/10 text-yellow-300',
    band: 'bg-yellow-500/50',
  },
  4: {
    label: 'SAFETY CAR',
    short: 'SC',
    dot: 'bg-amber-400',
    className: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    band: 'bg-amber-400/50',
  },
  5: {
    label: 'RED FLAG',
    short: 'RED',
    dot: 'bg-red-500',
    className: 'border-red-500/30 bg-red-500/10 text-red-300',
    band: 'bg-red-500/60',
  },
  6: {
    label: 'VIRTUAL SAFETY CAR',
    short: 'VSC',
    dot: 'bg-purple-400',
    className: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
    band: 'bg-purple-500/50',
  },
}
