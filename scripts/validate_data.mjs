import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const dataDir = join(root, 'public', 'data')
const failures = []
const dataWarnings = []
const noReplays = []
const WARNINGS = ['track-shape', 'car-positions']
const NO_REPLAY = ['positions-early', 'positions-late', 'lap-times']
const STEWARD_KINDS = ['penalty', 'served', 'investigation', 'no-further-investigation', 'after-race']
const PENALTIES = ['time', 'drive-through', 'stop-go']

function check(condition, message) {
  if (!condition) failures.push(message)
}

const races = JSON.parse(readFileSync(join(dataDir, 'races.json'), 'utf8'))
check(Array.isArray(races) && races.length > 0, 'races.json must be a non-empty array')

for (const meta of races) {
  if (meta.noReplay) {
    check(NO_REPLAY.includes(meta.noReplay), `${meta.id}: unknown reason for no replay`)
    check(!meta.file, `${meta.id}: has both a race file and a reason for no replay`)
    noReplays.push(`${meta.id}: ${meta.noReplay}`)
    continue
  }
  const file = join(dataDir, meta.file)
  const size = statSync(file).size
  const race = JSON.parse(readFileSync(file, 'utf8'))
  const prefix = `${meta.file}:`
  check(size < 8_000_000, `${prefix} raw size ${size} exceeds 8 MB`)
  check(race.version === 7, `${prefix} unknown schema version`)
  for (const field of ['id', 'year', 'round', 'name', 'circuitName', 'country']) {
    check(race.meta?.[field] === meta[field], `${prefix} ${field} differs from races.json`)
  }
  const warnings = race.meta?.warnings ?? []
  check(
    Array.isArray(warnings) && warnings.every((warning) => WARNINGS.includes(warning)),
    `${prefix} unknown data warning`,
  )
  check(
    JSON.stringify(meta.warnings ?? []) === JSON.stringify(warnings),
    `${prefix} races.json data warnings differ from the race file`,
  )
  // A data warning is shown to the viewer, so the race is still published.
  if (warnings.length > 0) dataWarnings.push(`${meta.id}: ${warnings.join(', ')}`)
  check(race.time?.count === race.time?.duration + 1, `${prefix} frame count mismatch`)
  check(race.time?.step === 1, `${prefix} expected a 1 s step`)
  // Clocks on Earth are set in quarters of an hour, from 12 hours behind UTC to 14 ahead.
  const offset = race.time?.gmtOffset
  check(
    Number.isInteger(offset) && offset % 900 === 0 && offset >= -12 * 3600 && offset <= 14 * 3600,
    `${prefix} invalid GMT offset`,
  )
  check(
    race.drivers?.length >= 19 && race.drivers?.length <= 22,
    `${prefix} expected 19 to 22 drivers`,
  )
  check(race.track?.points?.length > 100, `${prefix} track has too few points`)
  check(Array.isArray(race.track?.corners), `${prefix} corners must be an array`)
  check(race.status?.[0]?.start === 0, `${prefix} status must start at zero`)
  check(
    race.status?.at(-1)?.end === race.time.duration,
    `${prefix} status must end at race duration`,
  )

  // The times are the exporter's WEATHER_BEFORE and WEATHER_AFTER. The feed can have no weather at all; the replay then shows a clear sky and no numbers.
  check(Array.isArray(race.weather), `${prefix} missing weather`)
  const weather = race.weather ?? []
  if (weather.length === 0) console.warn(`${meta.id}: no weather`)
  weather.forEach((sample, index) => {
    const label = `${prefix} weather sample ${index + 1}`
    check(
      Number.isInteger(sample.time) &&
        sample.time >= -3600 &&
        sample.time <= race.time.duration + 900 &&
        (index === 0 || sample.time > weather[index - 1].time),
      `${label} outside its time or out of order`,
    )
    check(typeof sample.rain === 'boolean', `${label} missing rain`)
    const ranges = { air: [-10, 55], track: [-10, 80], wind: [0, 40], windFrom: [0, 359] }
    for (const [field, [least, most]] of Object.entries(ranges)) {
      check(sample[field] >= least && sample[field] <= most, `${label} ${field} out of range`)
    }
  })

  for (const driver of race.drivers) {
    for (const field of ['x', 'y', 'z', 'lap', 'pos', 'tyre']) {
      check(driver[field]?.length === race.time.count, `${prefix} ${driver.code}.${field} length`)
    }
    check(driver.pos[0] >= 1 && driver.pos[0] <= 22, `${prefix} ${driver.code} invalid grid slot`)
    check(driver.lap.at(-1) >= 1, `${prefix} ${driver.code} invalid lap`)
    check(typeof driver.dnf === 'boolean', `${prefix} ${driver.code} missing dnf flag`)

    check(Array.isArray(driver.stints), `${prefix} ${driver.code} missing stints`)
    const stints = driver.stints ?? []
    stints.forEach((stint, index) => {
      const label = `${prefix} ${driver.code} stint ${index + 1}`
      const previous = stints[index - 1]
      check(Number.isInteger(stint.tyre) && stint.tyre >= 0 && stint.tyre <= 5, `${label} unknown compound code`)
      check(
        stint.firstLap === (previous ? previous.lastLap + 1 : 1) && stint.lastLap >= stint.firstLap,
        `${label} overlaps another stint, leaves a lap out, or has no laps`,
      )
      check(
        Number.isFinite(stint.fitted) &&
          stint.fitted <= race.time.duration &&
          (previous ? stint.fitted > previous.fitted : stint.fitted === 0),
        `${label} fitted outside the race window or out of order`,
      )
      check(
        stint.tyreAge === null || (Number.isInteger(stint.tyreAge) && stint.tyreAge >= 0),
        `${label} invalid tyre age`,
      )
    })
    check(
      stints.length === 0 || stints.at(-1).lastLap === driver.lap.at(-1),
      `${prefix} ${driver.code} stints do not end at the driver's last lap`,
    )
    check(
      driver.tyre.every(
        (tyre, time) => tyre === (stints.findLast((stint) => stint.fitted <= time)?.tyre ?? 0),
      ),
      `${prefix} ${driver.code} frames and stints disagree on the tyre`,
    )

    const carFields = ['speed', 'gear', 'throttle', 'brake', 'drs']
    const present = carFields.filter((field) => Array.isArray(driver[field]))
    check(
      present.length === 0 || present.length === carFields.length,
      `${prefix} ${driver.code} incomplete car telemetry`,
    )
    for (const field of present) {
      check(
        driver[field].length === race.time.count,
        `${prefix} ${driver.code}.${field} length`,
      )
    }
    if (present.length === carFields.length) {
      const ranges = { speed: 400, gear: 8, throttle: 100, brake: 100, drs: 14 }
      for (const [field, maximum] of Object.entries(ranges)) {
        check(
          driver[field].every(
            (value) => value === null || (Number.isInteger(value) && value >= 0 && value <= maximum),
          ),
          `${prefix} ${driver.code}.${field} out of range`,
        )
      }
    }
  }
  check(
    race.drivers.some((driver) => Array.isArray(driver.speed)),
    `${prefix} no car telemetry`,
  )

  check(Array.isArray(race.overtakes), `${prefix} missing overtakes`)
  check(Array.isArray(race.pits), `${prefix} missing pits`)
  for (const event of race.overtakes) {
    check(
      Number.isFinite(event.raceTime) && event.raceTime >= 0 && event.raceTime <= race.time.duration,
      `${prefix} overtake ${event.id} time outside race`,
    )
    check(typeof event.overtakingDriver === 'string', `${prefix} overtake ${event.id} driver code`)
    // A pit stop's race time is the pit exit. Without a pit lane duration the entry
    // is unknown, so that stop is not checked.
    const pit = race.pits.find(
      (stop) =>
        [event.overtakingDriver, event.overtakenDriver].includes(stop.driver) &&
        stop.laneDuration !== null &&
        event.raceTime >= stop.raceTime - stop.laneDuration &&
        event.raceTime <= stop.raceTime,
    )
    check(!pit, `${prefix} overtake ${event.id} happens while ${pit?.driver} is in the pit lane`)
  }
  const duration = (value) => value === null || (Number.isFinite(value) && value > 0)
  for (const event of race.pits) {
    check(
      duration(event.stopDuration) && duration(event.laneDuration),
      `${prefix} pit ${event.id} duration must be a positive number or null`,
    )
    check(
      event.stopDuration !== null || event.laneDuration !== null,
      `${prefix} pit ${event.id} has neither a stop nor a pit lane duration`,
    )
    check([true, false, null].includes(event.sameSet), `${prefix} pit ${event.id} missing same-set mark`)
    check(
      event.sameSet !== true || event.compoundFrom === event.compoundTo,
      `${prefix} pit ${event.id} stays on the same set but changes compound`,
    )
  }

  check(Array.isArray(race.stewards), `${prefix} missing stewards`)
  check(Array.isArray(race.fastestLaps), `${prefix} missing fastestLaps`)
  const codes = new Set(race.drivers.map((driver) => driver.code))
  const inRace = (time) => Number.isFinite(time) && time >= 0 && time <= race.time.duration
  for (const entry of race.stewards ?? []) {
    const label = `${prefix} steward entry ${entry.id}`
    check(inRace(entry.raceTime), `${label} time outside race`)
    check(STEWARD_KINDS.includes(entry.kind), `${label} unknown kind`)
    check(
      entry.drivers?.length > 0 && entry.drivers.every((code) => codes.has(code)),
      `${label} names a driver not in the race`,
    )
    // Decisions after the chequered flag sit on the race window's last second.
    check(
      typeof entry.afterFlag === 'boolean' && (!entry.afterFlag || entry.raceTime === race.time.duration),
      `${label} after-the-flag decision must sit at the last second`,
    )
    const isPenalty = entry.kind === 'penalty' || entry.kind === 'served'
    check(
      isPenalty ? PENALTIES.includes(entry.penalty) : entry.penalty === null,
      `${label} penalty type does not match its kind`,
    )
    check(
      entry.penalty !== 'time' || (Number.isInteger(entry.seconds) && entry.seconds > 0),
      `${label} time penalty needs its seconds`,
    )
  }
  let record = Infinity
  for (const lap of race.fastestLaps ?? []) {
    const label = `${prefix} fastest lap ${lap.id}`
    check(inRace(lap.raceTime), `${label} time outside race`)
    check(codes.has(lap.driver), `${label} driver not in the race`)
    check(lap.lapTime > 0 && lap.lapTime < record, `${label} does not beat the record`)
    record = lap.lapTime
  }

  console.log(
    `${meta.id}: ${(size / 1_000_000).toFixed(2)} MB, ${race.drivers.length} drivers, ` +
      `${race.overtakes.length} overtakes, ${race.pits.length} pits, ${race.stewards.length} steward decisions, ` +
      `${race.fastestLaps.length} fastest laps, ${race.status.length} status intervals`,
  )
}

// Scenery files are named after the circuit, as the viewer looks them up.
const sceneryDir = join(root, 'public', 'scenery')
const circuits = new Set(races.map((race) => race.circuitName.toLowerCase().replaceAll(' ', '-')))
const listed = JSON.parse(readFileSync(join(sceneryDir, 'index.json'), 'utf8'))
const files = readdirSync(sceneryDir)
  .filter((file) => file.endsWith('.json') && file !== 'index.json')
  .map((file) => file.slice(0, -5))
check(
  JSON.stringify([...listed].sort()) === JSON.stringify(files.sort()),
  'scenery/index.json does not list exactly the files next to it',
)
const isPlace = (place, size) => place?.length === size && place.every(Number.isFinite)
for (const id of files) {
  const file = join(sceneryDir, `${id}.json`)
  const { location, street, pit, gravel, stands, buildings, trees } = JSON.parse(readFileSync(file, 'utf8'))
  const prefix = `scenery/${id}.json:`
  const outlines = (list, size) =>
    Array.isArray(list) &&
    list.every((ring) => ring?.length >= 3 && ring.every((place) => isPlace(place, size)))
  check(statSync(file).size < 250_000, `${prefix} larger than 250 kB`)
  check(circuits.has(id), `${prefix} no race at this circuit`)
  check(
    isPlace(location, 2) && Math.abs(location[0]) <= 90 && Math.abs(location[1]) <= 180,
    `${prefix} invalid location`,
  )
  check(typeof street === 'boolean', `${prefix} missing street flag`)
  check(outlines(gravel, 2), `${prefix} invalid gravel trap`)
  check(outlines(stands, 3), `${prefix} invalid grandstand`)
  check(outlines(buildings?.map(({ outline }) => outline), 2), `${prefix} invalid building`)
  check(buildings?.every(({ height }) => height > 0 && height < 1000), `${prefix} invalid building height`)
  check(Array.isArray(trees) && trees.every((tree) => isPlace(tree, 2)), `${prefix} invalid tree`)
  check(
    pit === null ||
      (pit?.lane?.every((place) => isPlace(place, 3)) &&
        pit.boxes?.length === 2 &&
        0 <= pit.boxes[0] &&
        pit.boxes[0] < pit.boxes[1] &&
        pit.boxes[1] < pit.lane.length),
    `${prefix} invalid pit lane`,
  )
}
const bare = [...circuits].filter((id) => !files.includes(id))
if (bare.length > 0) console.warn(`\nNo scenery yet for: ${bare.join(', ')}`)

if (dataWarnings.length > 0) {
  console.warn(`\n${dataWarnings.length} race(s) with a data warning:`)
  dataWarnings.forEach((warning) => console.warn(` - ${warning}`))
}
if (noReplays.length > 0) {
  console.warn(`\n${noReplays.length} race(s) listed without a replay:`)
  noReplays.forEach((race) => console.warn(` - ${race}`))
}
if (failures.length > 0) {
  console.error(`\n${failures.length} data validation failure(s):`)
  failures.forEach((failure) => console.error(` - ${failure}`))
  process.exit(1)
}
console.log(`\nAll ${races.length} races and ${files.length} scenery files valid.`)
