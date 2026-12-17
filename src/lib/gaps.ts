import type { DriverData, RaceData } from '@/types'

/** Seconds behind another car, whole laps behind it, or null when unknown. */
export type TimeBehind = { seconds: number } | { laps: number } | null

/** Further than this from the circuit (1/10 m), a position is a feed hole, not driving. */
const OFF_TRACK = 1000
/** More than this in one second (1/10 m) is a jump in the feed, not driving. */
const MAX_STEP = 1300
/** Shorter unbroken stretches, in frames, have too little data to trust. */
const MIN_STRETCH = 30

const progressCache = new WeakMap<RaceData, Map<string, Float64Array>>()

/**
 * Distance driven at every frame, in laps from the start line. It follows the
 * car around the circuit, because the lap feed does not change at the exact
 * frame the car crosses the line. NaN where the position feed is broken.
 */
function driverProgress(
  driver: DriverData,
  points: RaceData['track']['points'],
  lapFrames: number,
) {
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
  let stretch = 0
  let known = -1
  // Everyone starts within half a lap of the line. After a break, pick the lap
  // that fits the time since the last good position.
  const closeStretch = (end: number) => {
    const expected =
      known < 0 ? stretch / lapFrames : progress[known] + (stretch - known) / lapFrames
    const shift = end - stretch < MIN_STRETCH ? NaN : Math.round(expected - progress[stretch])
    for (let i = stretch; i < end; i += 1) progress[i] += shift
    if (!Number.isNaN(shift)) known = end - 1
    stretch = end
  }

  let onTrack = false
  for (let i = 0; i < count; i += 1) {
    const previous = fraction
    // Search near the last position first, so crossing sections cannot be confused.
    if (onTrack) project(driver.x[i], driver.y[i], segment - 3, 12)
    if (!onTrack || distance > OFF_TRACK) project(driver.x[i], driver.y[i], 0, segments)
    const found = distance <= OFF_TRACK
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
  return progress
}

function median(values: number[]) {
  return values.sort((a, b) => a - b)[values.length >> 1]
}

/**
 * Puts every car on the right lap. A glitch at the start can leave one a lap
 * out, which shows as a steady offset from the lap feed that the other cars do
 * not have. The feed itself can be a lap out, but then it is out for everyone.
 */
function alignLaps(drivers: DriverData[], progress: Float64Array[], count: number) {
  const offsets: number[][] = drivers.map(() => [])
  for (let i = 0; i < count; i += 1) {
    const running = drivers.flatMap((driver, d) =>
      i <= driver.last && !Number.isNaN(progress[d][i])
        ? [{ d, offset: driver.lap[i] - progress[d][i] }]
        : [],
    )
    if (running.length === 0) continue
    const field = median(running.map((car) => car.offset))
    running.forEach((car) => offsets[car.d].push(car.offset - field))
  }
  offsets.forEach((values, d) => {
    const shift = values.length > 0 ? Math.round(median(values)) : 0
    if (shift !== 0) progress[d] = progress[d].map((value) => value + shift)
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
    cached = new Map(race.drivers.map((driver, d) => [driver.code, progress[d]]))
    progressCache.set(race, cached)
  }
  return cached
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
  if (lead >= 1) return { laps: Math.floor(lead) }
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
