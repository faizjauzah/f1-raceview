import type { RaceData } from '@/types'

/** Where the sun stands, in degrees: its height above the horizon, and its direction from north over east. */
export type Sun = { height: number; azimuth: number }

const RADIANS = Math.PI / 180
const DAY = 86_400_000
/** Noon on 1 January 2000 UTC, from which the sun's position is counted. */
const EPOCH = Date.UTC(2000, 0, 1, 12)

/**
 * The position of the sun at a moment, in milliseconds UTC, for a place in degrees. The Astronomical
 * Almanac's short formula: good to a hundredth of a degree, without the bending of light in the air.
 */
export function sunAt(moment: number, [latitude, longitude]: [number, number]): Sun {
  const days = (moment - EPOCH) / DAY
  const anomaly = (357.528 + 0.9856003 * days) * RADIANS
  const along =
    (280.46 + 0.9856474 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RADIANS
  const tilt = (23.439 - 0.0000004 * days) * RADIANS
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along))
  const declination = Math.asin(Math.sin(tilt) * Math.sin(along))
  const siderealHours = 18.697374558 + 24.06570982441908 * days
  const hourAngle = (siderealHours * 15 + longitude) * RADIANS - ascension
  const north = latitude * RADIANS
  const height = Math.asin(
    Math.sin(north) * Math.sin(declination) +
      Math.cos(north) * Math.cos(declination) * Math.cos(hourAngle),
  )
  const azimuth = Math.atan2(
    -Math.sin(hourAngle),
    Math.tan(declination) * Math.cos(north) - Math.sin(north) * Math.cos(hourAngle),
  )
  return { height: height / RADIANS, azimuth: (azimuth / RADIANS + 360) % 360 }
}

/** The moment of a playback time, in milliseconds UTC. */
export function momentAt(time: Pick<RaceData['time'], 'start'>, playbackTime: number): number {
  // The feed gives microseconds, and only three decimals are sure to work in every browser.
  return Date.parse(time.start.replace(/(\.\d{3})\d+/, '$1')) + playbackTime * 1000
}

/** The direction to the sun in the scene, where north is -z and east is +x. */
export function sunDirection({ height, azimuth }: Sun): { x: number; y: number; z: number } {
  const level = Math.cos(height * RADIANS)
  return {
    x: Math.sin(azimuth * RADIANS) * level,
    y: Math.sin(height * RADIANS),
    z: -Math.cos(azimuth * RADIANS) * level,
  }
}

/** Red, green and blue from 0 to 1, as in a hex colour. */
export type Rgb = [red: number, green: number, blue: number]

/** The light of the Scenic style at one height of the sun. */
export type Light = {
  /** The strength of the direct light of the sun, and how dark its shadows are, from 0 to 1. */
  sun: number
  shadow: number
  sunColor: Rgb
  /**
   * The light from the whole sky, and what the ground gives back. At night the ground is lit by the
   * floodlighting, which only shines from above, so it is what lights the walls.
   */
  sky: number
  skyColor: Rgb
  groundColor: Rgb
  /** What the sky looks like: overhead, at the horizon, and around the sun. */
  zenith: Rgb
  horizon: Rgb
  glowColor: Rgb
  glow: number
  /** How far the sun itself shows in the sky, from 0 to 1. */
  disc: number
  /** How far the floodlighting and the lights in the windows are on, from 0 to 1. */
  floodlighting: number
}

const rgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

type Step = Omit<Light, 'floodlighting' | 'disc'> & { height: number }

/** The light at some heights of the sun, from night to midday. In between it is mixed. */
const STEPS: Step[] = [
  {
    height: -14,
    sun: 0,
    shadow: 0,
    sunColor: rgb('#ff8a4a'),
    sky: 3.9,
    skyColor: rgb('#a6b1c8'),
    groundColor: rgb('#2f2d2a'),
    zenith: rgb('#0b0e19'),
    horizon: rgb('#1c2233'),
    glowColor: rgb('#2a2430'),
    glow: 0,
  },
  {
    height: -6,
    sun: 0,
    shadow: 0,
    sunColor: rgb('#ff8a4a'),
    sky: 3.9,
    skyColor: rgb('#a4adc4'),
    groundColor: rgb('#363431'),
    zenith: rgb('#0e1424'),
    horizon: rgb('#4b3a48'),
    glowColor: rgb('#8a5140'),
    glow: 0.55,
  },
  {
    height: 0,
    sun: 0,
    shadow: 0,
    sunColor: rgb('#ff8a4a'),
    sky: 3.6,
    skyColor: rgb('#abaec4'),
    groundColor: rgb('#857e7c'),
    zenith: rgb('#24406b'),
    horizon: rgb('#b0695a'),
    glowColor: rgb('#d97f4c'),
    glow: 0.9,
  },
  {
    height: 7,
    sun: 3.2,
    shadow: 0.7,
    sunColor: rgb('#ffb27a'),
    sky: 3.4,
    skyColor: rgb('#b6bccb'),
    groundColor: rgb('#66605a'),
    zenith: rgb('#3a628f'),
    horizon: rgb('#d0946c'),
    glowColor: rgb('#efb07c'),
    glow: 0.85,
  },
  {
    height: 11,
    sun: 3.42,
    shadow: 0.71,
    sunColor: rgb('#ffbc89'),
    sky: 3.18,
    skyColor: rgb('#b7bfcf'),
    groundColor: rgb('#625d57'),
    zenith: rgb('#3b638f'),
    horizon: rgb('#d2a27a'),
    glowColor: rgb('#eeb989'),
    glow: 0.8,
  },
  {
    // Between orange and blue the horizon is grey, so it passes that quickly.
    height: 15,
    sun: 3.53,
    shadow: 0.72,
    sunColor: rgb('#ffc190'),
    sky: 3.07,
    skyColor: rgb('#b8c1d1'),
    groundColor: rgb('#605c55'),
    zenith: rgb('#3c648f'),
    horizon: rgb('#8fa4bd'),
    glowColor: rgb('#edbd90'),
    glow: 0.77,
  },
  {
    height: 25,
    sun: 4.2,
    shadow: 0.75,
    sunColor: rgb('#ffe0bb'),
    sky: 2.4,
    skyColor: rgb('#bccadd'),
    groundColor: rgb('#55534c'),
    zenith: rgb('#3f678f'),
    horizon: rgb('#7fa3c8'),
    glowColor: rgb('#e8d6b8'),
    glow: 0.6,
  },
  {
    height: 55,
    sun: 4.4,
    shadow: 0.75,
    sunColor: rgb('#fff1de'),
    sky: 2.3,
    skyColor: rgb('#c4d2e4'),
    groundColor: rgb('#5a584f'),
    zenith: rgb('#42709c'),
    horizon: rgb('#78a2cd'),
    glowColor: rgb('#eee6d2'),
    glow: 0.5,
  },
]

/** The floodlighting starts with the sun this high, and is fully on with it this low, in degrees. */
const LIGHTS_START = 8
const LIGHTS_FULL = -4

const mix = (a: number, b: number, share: number) => a + (b - a) * share

/** The light under a clear sky for a height of the sun in degrees. Only the height decides, so any race gets its night. */
export function lightAt(height: number): Light {
  const next = STEPS.findIndex((step) => step.height > height)
  const to = STEPS[next === -1 ? STEPS.length - 1 : next]
  const from = STEPS[next === -1 ? STEPS.length - 1 : Math.max(0, next - 1)]
  const share = from === to ? 0 : (height - from.height) / (to.height - from.height)
  const number = (key: 'sun' | 'shadow' | 'sky' | 'glow') => mix(from[key], to[key], share)
  const color = (
    key: 'sunColor' | 'skyColor' | 'groundColor' | 'zenith' | 'horizon' | 'glowColor',
  ) => from[key].map((part, index) => mix(part, to[key][index], share)) as Rgb
  const on = Math.max(0, Math.min(1, (LIGHTS_START - height) / (LIGHTS_START - LIGHTS_FULL)))
  return {
    sun: number('sun'),
    shadow: number('shadow'),
    sunColor: color('sunColor'),
    sky: number('sky'),
    skyColor: color('skyColor'),
    groundColor: color('groundColor'),
    zenith: color('zenith'),
    horizon: color('horizon'),
    glowColor: color('glowColor'),
    glow: number('glow'),
    disc: 1,
    floodlighting: on * on * (3 - 2 * on),
  }
}

/**
 * What is left of the sun's light, its shadows and the light of the sky under full clouds, and how
 * much of the sun's light the clouds scatter, so that it comes from the whole sky.
 */
const CLOUDY = { sun: 0.15, shadow: 0.3, sky: 0.8, scattered: 0.35 }

/** The same light with clouds over the sky, from 0 (clear) to 1. */
export function overcast(light: Light, cloud: number): Light {
  if (cloud === 0) return light
  const brightness = ([red, green, blue]: Rgb) => 0.3 * red + 0.59 * green + 0.11 * blue
  // Clouds are grey with a little blue, and as bright as the sky behind them.
  const grey = (value: number): Rgb => [value * 0.97, value, value * 1.05]
  const toward = (color: Rgb, value: number) =>
    grey(value).map((part, index) => mix(color[index], part, cloud)) as Rgb
  const sky = (brightness(light.zenith) + brightness(light.horizon)) / 2
  return {
    ...light,
    sun: light.sun * mix(1, CLOUDY.sun, cloud),
    shadow: light.shadow * mix(1, CLOUDY.shadow, cloud),
    sunColor: toward(light.sunColor, brightness(light.sunColor)),
    sky: light.sky * mix(1, CLOUDY.sky, cloud) + light.sun * CLOUDY.scattered * cloud,
    skyColor: toward(light.skyColor, brightness(light.skyColor)),
    // Darker overhead than at the horizon, as on a clear day.
    zenith: toward(light.zenith, sky * 0.85),
    horizon: toward(light.horizon, sky * 1.1),
    glowColor: toward(light.glowColor, sky * 1.1),
    glow: light.glow * (1 - cloud),
    disc: 1 - cloud,
  }
}
