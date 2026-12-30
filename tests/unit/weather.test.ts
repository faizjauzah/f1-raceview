import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { RaceData, WeatherSample } from '../../src/types.ts'
import { compass, raceWeather, readingAt } from '../../src/lib/weather.ts'

const MINUTE = 60
const SOFT = 1
const INTERMEDIATE = 4

const sample = (minute: number, rain = false, values: Partial<WeatherSample> = {}): WeatherSample => ({
  time: minute * MINUTE,
  rain,
  air: 20,
  track: 30,
  wind: 2,
  windFrom: 90,
  ...values,
})

/** A race of an hour with a sample every minute, from half an hour before the start. */
function race(rainy: (minute: number) => boolean, tyre: (minute: number) => number = () => SOFT) {
  const duration = 60 * MINUTE
  const tyres = Array.from({ length: duration + 1 }, (_, time) => tyre(time / MINUTE))
  const drivers = ['AAA', 'BBB'].map((code) => ({ code, first: 0, last: duration, tyre: tyres }))
  const weather = Array.from({ length: 91 }, (_, index) => sample(index - 30, rainy(index - 30)))
  return { time: { step: 1, duration, count: duration + 1 }, drivers, weather } as unknown as RaceData
}

const at = (minute: number) => minute * MINUTE
const real = (id: string) => JSON.parse(readFileSync(`public/data/${id}.json`, 'utf8')) as RaceData

test('the numbers are those of the last sample, never a later one', () => {
  const samples = [sample(-1, false, { air: 18 }), sample(1, false, { air: 19 }), sample(2, false, { air: 21 })]
  assert.equal(readingAt(samples, 0)?.air, 18)
  assert.equal(readingAt(samples, 59)?.air, 18)
  assert.equal(readingAt(samples, 60)?.air, 19)
  assert.equal(readingAt(samples, 5000)?.air, 21)
})

test('a race whose samples start late shows its first one, and a race without samples none', () => {
  assert.equal(readingAt([sample(3, false, { air: 25 })], 0)?.air, 25)
  assert.equal(readingAt([], 0), null)
})

test('the wind has the name of the direction it comes from', () => {
  const names = { 0: 'N', 22: 'N', 23: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW', 338: 'N', 359: 'N' }
  for (const [degrees, name] of Object.entries(names)) assert.equal(compass(Number(degrees)), name, degrees)
})

test('a dry race has a clear sky, no rain and a dry track', () => {
  const { cloud, rain, wet } = raceWeather(race(() => false))
  for (const minute of [0, 20, 60]) {
    assert.deepEqual([cloud(at(minute)), rain(at(minute)), wet(at(minute))], [0, 0, 0])
  }
})

test('clouds come before the rain, stay while it falls, and go after it', () => {
  const { cloud, rain } = raceWeather(race((minute) => minute >= 20 && minute <= 30))
  assert.equal(cloud(at(4)), 0)
  assert.ok(cloud(at(12)) > 0 && cloud(at(12)) < 1)
  assert.equal(rain(at(12)), 0)
  assert.equal(rain(at(25)), 1)
  for (let time = at(17); time <= at(33); time += 10) assert.equal(cloud(time), 1)
  assert.equal(rain(at(35)), 0)
  assert.equal(cloud(at(46)), 0)
})

test('one sample of rain is a light shower', () => {
  const { rain } = raceWeather(race((minute) => minute === 20))
  assert.ok(rain(at(20)) > 0.2 && rain(at(20)) < 0.6)
})

test('rain leaves a track that is damp on slicks and dries slowly', () => {
  const { wet } = raceWeather(race((minute) => minute >= 20 && minute <= 30))
  assert.equal(wet(at(15)), 0)
  assert.ok(wet(at(30)) > 0.3 && wet(at(30)) < 0.7)
  assert.ok(wet(at(34)) > 0 && wet(at(34)) < wet(at(30)))
  assert.equal(wet(at(55)), 0)
})

test('rain from before the start leaves a damp track at the start', () => {
  const { wet, rain } = raceWeather(race((minute) => minute <= -5))
  assert.equal(rain(0), 0)
  assert.ok(wet(0) > 0)
})

test('the track is wet while the cars are on wet tyres, even when the feed has no rain', () => {
  const { wet, cloud } = raceWeather(
    race(() => false, (minute) => (minute < 25 ? INTERMEDIATE : SOFT)),
  )
  assert.equal(wet(0), 1)
  assert.equal(wet(at(24)), 1)
  assert.ok(wet(at(30)) > 0 && wet(at(30)) < 1)
  assert.equal(wet(at(50)), 0)
  assert.equal(cloud(at(10)), 0)
})

test('a car that is out says nothing about the track', () => {
  const data = race(() => false)
  const out = { ...data.drivers[0], last: 60, tyre: data.drivers[0].tyre.map(() => INTERMEDIATE) }
  assert.equal(raceWeather({ ...data, drivers: [out, data.drivers[1]] }).wet(at(40)), 0)
})

test('a race without weather has a clear sky', () => {
  const { cloud, rain, wet } = raceWeather({ ...race(() => false), weather: [] })
  assert.deepEqual([cloud(at(10)), rain(at(10)), wet(at(10))], [0, 0, 0])
})

test('rain after the finish only clouds a race that had rain itself', () => {
  // Montreal 2025 and Miami 2026 stayed dry to the flag. Interlagos 2026 finished between two showers.
  const atFinish = (id: string) => raceWeather(real(id)).cloud(real(id).time.duration)
  assert.equal(atFinish('montreal-2025'), 0)
  assert.equal(atFinish('miami-2026'), 0)
  assert.equal(atFinish('interlagos-2026'), 1)
})

test('the track is wet when it was in real races with rain, and the weather never jumps', () => {
  const melbourne = raceWeather(real('melbourne-2025'))
  // Wet at the start, dry enough for slicks after an hour and a quarter, and then the late shower.
  assert.equal(melbourne.wet(0), 1)
  assert.equal(melbourne.rain(at(75)), 0)
  assert.equal(melbourne.rain(at(84)), 1)
  assert.equal(melbourne.wet(at(95)), 1)
  // The drizzle at Zandvoort in 2026 kept nobody off slicks.
  const zandvoort = real('zandvoort-2026')
  const drizzle = raceWeather(zandvoort)
  for (let time = 0; time <= zandvoort.time.duration; time += 30) assert.ok(drizzle.wet(time) <= 0.5)

  for (const id of ['melbourne-2025', 'silverstone-2025', 'zandvoort-2026']) {
    const data = real(id)
    const weather = raceWeather(data)
    for (const part of ['cloud', 'rain', 'wet'] as const) {
      for (let time = 1; time <= data.time.duration; time += 1) {
        const [before, now] = [weather[part](time - 1), weather[part](time)]
        assert.ok(now >= 0 && now <= 1 && Math.abs(now - before) < 0.02, `${id} ${part} at ${time}`)
      }
    }
  }
})
