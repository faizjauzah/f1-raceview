import type { DriverData, RaceData } from '@/types'

/** Seconds behind another car, whole laps behind it, or null when unknown. */
export type TimeBehind = { seconds: number } | { laps: number } | null

/** Further than this from the circuit (1/10 m), a position is a feed hole, not driving. */
const OFF_TRACK = 1000
/** More than this in one second (1/10 m) is a jump in the feed, not driving. */
const MAX_STEP = 1300
/** Shorter unbroken stretches, in frames, have too little data to trust. */
const MIN_STRETCH = 30
/** A car this fast (km/h) that moves less than this (1/10 m) in a second has a frozen position. */
const FROZEN_SPEED = 30
const FROZEN_STEP = 5
/** Shorter freezes, in frames, are only late samples. */
const MIN_FREEZE = 3

type Stretch = { start: number; end: number }
type Progress = { laps: Float64Array; stretches: Stretch[] }

const progressCache = new WeakMap<RaceData, Map<string, Float64Array>>()

/** Marks the frames where the position stands still although the car is driving. */
function frozenFrames(driver: DriverData) {
  const count = driver.x.length
  const frozen = new Uint8Array(count)
  let start = 1
  for (let i = 1; i <= count; i += 1) {
    const still =
      i < count &&
      (driver.speed?.[i] ?? 0) > FROZEN_SPEED &&
      Math.hypot(driver.x[i] - driver.x[i - 1], driver.y[i] - driver.y[i - 1]) <= FROZEN_STEP
    if (still) continue
    if (i - start >= MIN_FREEZE) frozen.fill(1, start, i)
    start = i + 1
  }
  return frozen
}

/**
 * Distance driven at every frame, in laps from the start line. It follows the
 * car around the circuit, because the lap feed does not change at the exact
 * frame the car crosses the line. NaN where the position feed is broken.
 */
function driverProgress(
  driver: DriverData,
  points: RaceData['track']['points'],
  lapFrames: number,
): Progress {
  const frozen = frozenFrames(driver)
  const segments = points.length - 1
  const starts = new Float64Array(segments + 1)
  for (let j = 0; j < segments; j += 1) {
    starts[j + 1] =
      starts[j] + Math.hypot(points[j + 1][0] - points[j][0], points[j + 1][1] - points[j][1])
  }
  const total = starts[segments]

  let segment = 0
  let distance = Infinity
  let fraction = 0
  const project = (x: number, y: number, from: number, count: number) => {
    distance = Infinity
    for (let k = 0; k < count; k += 1) {
      const j = (from + k + segments) % segments
      const length = starts[j + 1] - starts[j]
      if (length === 0) continue
      const dx = (points[j + 1][0] - points[j][0]) / length
      const dy = (points[j + 1][1] - points[j][1]) / length
      const px = x - points[j][0]
      const py = y - points[j][1]
      const along = Math.max(0, Math.min(length, px * dx + py * dy))
      const off = Math.hypot(px - along * dx, py - along * dy)
      if (off < distance) {
        distance = off
        segment = j
        fraction = (starts[j] + along) / total
      }
    }
  }

  const count = driver.x.length
  const progress = new Float64Array(count)
  const stretches: Stretch[] = []
  let stretch = 0
  let known = -1
  // Everyone starts within half a lap of the line. After a break, pick the lap
  // that fits the time since the last good position.
  const closeStretch = (end: number) => {
    const expected =
      known < 0 ? stretch / lapFrames : progress[known] + (stretch - known) / lapFrames
    const shift = end - stretch < MIN_STRETCH ? NaN : Math.round(expected - progress[stretch])
    for (let i = stretch; i < end; i += 1) progress[i] += shift
    if (!Number.isNaN(shift)) {
      known = end - 1
      stretches.push({ start: stretch, end })
    }
    stretch = end
  }

  let onTrack = false
  for (let i = 0; i < count; i += 1) {
    const previous = fraction
    // Search near the last position first, so crossing sections cannot be confused.
    if (onTrack) project(driver.x[i], driver.y[i], segment - 3, 12)
    if (!onTrack || distance > OFF_TRACK) project(driver.x[i], driver.y[i], 0, segments)
    const found = distance <= OFF_TRACK && !frozen[i]
    const step = fraction - previous - Math.round(fraction - previous)
    if (onTrack && found && Math.abs(step) * total <= MAX_STEP) {
      progress[i] = progress[i - 1] + step
    } else {
      closeStretch(i)
      progress[i] = found ? fraction : NaN
    }
    onTrack = found
  }
  closeStretch(count)
  return { laps: progress, stretches }
}

function median(values: number[]) {
  return values.sort((a, b) => a - b)[values.length >> 1]
}

/**
 * Puts every car on the right lap. A break in the feed can leave a stretch a
 * lap out, which shows as a steady offset from the lap feed that the other cars
 * do not have. The feed itself can be a lap out, but then it is out for everyone.
 */
function alignLaps(drivers: DriverData[], progress: Progress[], count: number) {
  const field = new Float64Array(count)
  for (let i = 0; i < count; i += 1) {
    field[i] = median(
      drivers.flatMap((driver, d) => {
        const offset = driver.lap[i] - progress[d].laps[i]
        return i <= driver.last && !Number.isNaN(offset) ? [offset] : []
      }),
    )
  }
  drivers.forEach((driver, d) => {
    const { laps, stretches } = progress[d]
    for (const { start, end } of stretches) {
      const offsets: number[] = []
      for (let i = start; i < end && i <= driver.last; i += 1) {
        offsets.push(driver.lap[i] - laps[i] - field[i])
      }
      const shift = offsets.length > 0 ? Math.round(median(offsets)) : 0
      if (shift !== 0) for (let i = start; i < end; i += 1) laps[i] += shift
    }
  })
}

function raceProgress(race: RaceData) {
  let cached = progressCache.get(race)
  if (!cached) {
    const lapFrames = race.time.count / race.meta.totalLaps
    const progress = race.drivers.map((driver) =>
      driverProgress(driver, race.track.points, lapFrames),
    )
    alignLaps(race.drivers, progress, race.time.count)
    cached = new Map(race.drivers.map((driver, d) => [driver.code, progress[d].laps]))
    progressCache.set(race, cached)
  }
  return cached
}

function lapAt(race: RaceData, code: string, index: number) {
  return race.drivers.find((driver) => driver.code === code)?.lap[index] ?? 0
}

/**
 * How long ago `ahead` passed the point where `behind` is at a frame. Null
 * until both cars have passed the same point, or while the order on track does
 * not match the one asked for.
 */
export function timeBehind(
  race: RaceData,
  behind: string,
  ahead: string,
  index: number,
): TimeBehind {
  const progress = raceProgress(race)
  const own = progress.get(behind)
  const other = progress.get(ahead)
  if (!own || !other) return null
  const point = own[index]
  const lead = other[index] - point
  if (!(lead >= 0)) return null
  if (lead >= 1) {
    // More laps than the lap feed allows means a position is a lap out.
    const laps = Math.floor(lead)
    return laps <= lapAt(race, ahead, index) - lapAt(race, behind, index) ? { laps } : null
  }
  // Less than a lap that took over two means one of them was stopped: not a real time.
  const oldest = Math.max(0, index - (2 * race.time.count) / race.meta.totalLaps)
  for (let i = index; i > oldest; i -= 1) {
    if (Number.isNaN(other[i - 1])) return null
    if (other[i - 1] <= point) {
      const passed = i - 1 + (point - other[i - 1]) / (other[i] - other[i - 1] || 1)
      return { seconds: (index - passed) * race.time.step }
    }
  }
  return null
}
