import type { RaceData, WeatherSample } from '@/types'

/** The sample that is current at a playback time, or null for a race without any. */
export function readingAt(weather: WeatherSample[], time: number): WeatherSample | null {
  return weather.findLast((sample) => sample.time <= time) ?? weather[0] ?? null
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

/** The name of a direction in degrees from north over east. */
export function compass(degrees: number): string {
  return COMPASS[Math.round(degrees / 45) % COMPASS.length]
}

/** How far a sample of rain reaches, in seconds. The feed often switches between rain and none. */
const SHOWER = 150
/** The sky is grey this long before and after a sample of rain, and then clears until the second time. */
const CLOUDED = 4 * 60
const CLEARED = 14 * 60
/** The compounds for a wet track: intermediate and wet. */
const WET_TYRES = [4, 5]
/** How wet rain makes a track on which every car stays on slicks. */
const DAMP = 0.5
/** The seconds in which a track gets wet, and in which it dries. */
const SOAKING = 60
const DRYING = 15 * 60
/** The seconds before the start from which the rain still counts: the exporter's WEATHER_BEFORE. */
const BEFORE = 3600

/** The weather of the Scenic style at a playback time, each from 0 to 1. */
export type RaceWeather = {
  /** How far clouds cover the sky. */
  cloud: (time: number) => number
  /** How hard the rain is drawn: the share of the samples around this time that have rain. */
  rain: (time: number) => number
  /** How wet the track is. */
  wet: (time: number) => number
}

/**
 * The weather during a race. The feed only says whether it rains, so the clouds are an estimate from
 * the rain, and the wet track one from the rain and from the tyres the cars are on.
 */
export function raceWeather({
  weather,
  drivers,
  time: { step, duration },
}: Pick<RaceData, 'weather' | 'drivers' | 'time'>): RaceWeather {
  const rainy = weather.filter((sample) => sample.rain).map((sample) => sample.time)
  // A race that stayed dry to the flag keeps its clear sky, even when it rained soon after.
  const rained = rainy.some((time) => time >= 0 && time <= duration)
  const showers = rained ? rainy : rainy.filter((time) => time < 0)

  const cloud = (time: number) => {
    const nearest = Math.min(...showers.map((shower) => Math.abs(shower - time)))
    const share = Math.max(0, Math.min(1, (CLEARED - nearest) / (CLEARED - CLOUDED)))
    return share * share * (3 - 2 * share)
  }

  const rain = (time: number) => {
    let near = 0
    let withRain = 0
    for (const sample of weather) {
      const weight = Math.max(0, 1 - Math.abs(sample.time - time) / SHOWER)
      near += weight
      if (sample.rain) withRain += weight
    }
    return near > 0 ? withRain / near : 0
  }

  /** The share of the running cars on tyres for a wet track. */
  const onWetTyres = (time: number) => {
    const running = drivers.filter(({ first, last }) => time >= first && time <= last)
    const index = Math.floor(time / step)
    const wet = running.filter(({ tyre }) => WET_TYRES.includes(tyre[index]))
    return running.length > 0 ? wet.length / running.length : 0
  }

  // How wet the track is depends on what came before, so it is worked out once, for every second.
  const wetness = new Float32Array(Math.floor(duration) + 1)
  let level = 0
  for (let time = -BEFORE; time < wetness.length; time += 1) {
    const target = Math.max(DAMP * rain(time), onWetTyres(Math.max(0, time)))
    level = Math.max(level - 1 / DRYING, Math.min(level + 1 / SOAKING, target))
    if (time >= 0) wetness[time] = Math.max(0, level)
  }

  return {
    cloud,
    rain,
    wet: (time) => wetness[Math.max(0, Math.min(wetness.length - 1, Math.floor(time)))],
  }
}
