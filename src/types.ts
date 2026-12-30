type RaceEntry = {
  id: string
  year: number
  round: number
  name: string
  circuitName: string
  country: string
}

export type RaceMeta = RaceEntry & {
  totalLaps: number
  file: string
  warnings?: DataWarning[]
  noReplay?: undefined
}

/** Why a completed race has no replay. */
export type NoReplayReason = 'positions-early' | 'positions-late' | 'lap-times'

/** A race in the list: one with a replay, or one with the reason it has none. */
export type ListedRace = RaceMeta | (RaceEntry & { noReplay: NoReplayReason })

export type DataWarning = 'track-shape' | 'car-positions'

export type TrackPoint = [number, number, number]

export type Corner = {
  n: string
  x: number
  y: number
  z: number
  at: number
}

/** The laps a driver completes on one set of tyres. */
export type Stint = {
  /** The compound code, as in the frames; 0 is unknown. */
  tyre: number
  firstLap: number
  lastLap: number
  /** The race clock time at which the set was fitted. */
  fitted: number
  /** The laps the set had done when it was fitted. */
  tyreAge: number | null
}

export type DriverData = {
  code: string
  number: number
  name: string
  team: string
  color: string
  dnf: boolean
  first: number
  last: number
  x: number[]
  y: number[]
  z: number[]
  lap: number[]
  pos: number[]
  tyre: number[]
  /** In order, without gaps. Empty when the feed has none for this driver. */
  stints: Stint[]
  speed?: (number | null)[]
  gear?: (number | null)[]
  throttle?: (number | null)[]
  brake?: (number | null)[]
  drs?: (number | null)[]
}

export type PitStop = {
  id: string
  driver: string
  lap: number
  raceTime: number
  stopDuration: number | null
  laneDuration: number | null
  compoundFrom: string | null
  compoundTo: string | null
  /** The car left on the set it came in on. Null when the feed does not say. */
  sameSet: boolean | null
  x: number
  y: number
  z: number
}

export type Overtake = {
  id: string
  raceTime: number
  lap: number
  overtakingDriver: string
  overtakenDriver: string
  newPosition: number
  locationLabel: string
  x: number
  y: number
  z: number
}

export type Retirement = {
  id: string
  driver: string
  lap: number
  raceTime: number
  position: number
  /** The car never moved in the race window. */
  atStart: boolean
  x: number
  y: number
  z: number
}

export type StewardEntry = {
  id: string
  kind: 'penalty' | 'served' | 'investigation' | 'no-further-investigation' | 'after-race'
  /** Every car the decision names; one entry per incident. */
  drivers: string[]
  penalty: 'time' | 'drive-through' | 'stop-go' | null
  seconds: number | null
  reason: string | null
  raceTime: number
  lap: number
  /** Announced after the chequered flag, so placed at the last second. */
  afterFlag: boolean
  x: number
  y: number
  z: number
}

/** A moment the race's fastest lap changed hands. */
export type FastestLap = {
  id: string
  driver: string
  lap: number
  lapTime: number
  raceTime: number
  x: number
  y: number
  z: number
}

export type StatusInterval = {
  start: number
  end: number
  status: number
}

/** What the circuit's weather station measured at one moment; there is about one sample a minute. */
export type WeatherSample = {
  /** On the race clock; negative before the start, and up to 15 minutes after the finish. */
  time: number
  rain: boolean
  /** The temperatures of the air and of the track's surface, in °C. */
  air: number
  track: number
  /** In metres per second. */
  wind: number
  /** The direction the wind comes from, in degrees from north over east. */
  windFrom: number
}

export type RaceData = {
  version: number
  meta: RaceMeta
  time: {
    /** The start of the race window, in UTC. */
    start: string
    /** The seconds the circuit's clock is ahead of UTC, daylight saving included; negative when behind. */
    gmtOffset: number
    step: number
    duration: number
    count: number
  }
  track: {
    points: TrackPoint[]
    corners: Corner[]
    start: TrackPoint
    length: number
  }
  drivers: DriverData[]
  pits: PitStop[]
  overtakes: Overtake[]
  stewards: StewardEntry[]
  fastestLaps: FastestLap[]
  /** Derived in the browser when the race loads; not in the race file. */
  retirements: Retirement[]
  status: StatusInterval[]
  /** In order. Empty when the feed has none. */
  weather: WeatherSample[]
}

export type HighlightEvent = {
  [K in FeedItem['kind']]: { kind: K; event: Extract<FeedItem, { kind: K }>['raw'] }
}[FeedItem['kind']]

export type FeedItem =
  | {
      kind: 'overtake'
      id: string
      time: number
      lap: number
      driver: string
      other: string
      label: string
      position: number
      raw: Overtake
    }
  | {
      kind: 'pit'
      id: string
      time: number
      lap: number
      driver: string
      raw: PitStop
    }
  | {
      kind: 'retirement'
      id: string
      time: number
      lap: number
      driver: string
      raw: Retirement
    }
  | {
      /** A penalty given, or served. */
      kind: 'penalty'
      id: string
      time: number
      lap: number
      driver: string
      raw: StewardEntry
    }
  | {
      kind: 'investigation'
      id: string
      time: number
      lap: number
      driver: string
      raw: StewardEntry
    }
  | {
      kind: 'fastest'
      id: string
      time: number
      lap: number
      driver: string
      raw: FastestLap
    }

/** What stands around a circuit. Places are feed positions, like the track points. */
export type SceneryData = {
  /** Where the circuit is, in degrees. It decides where the sun stands. */
  location: [latitude: number, longitude: number]
  /** A street circuit: walls beside the road, and no runoff. */
  street: boolean
  /**
   * The way through the pits, the first and last point of it with a pit box, and whether the
   * garages stand between it and the track.
   */
  pit: { lane: TrackPoint[]; boxes: [first: number, last: number]; inner: boolean } | null
  /** The outline of each gravel trap. */
  gravel: [x: number, y: number][][]
  trees: [x: number, y: number][]
  /** The corners of each grandstand, with their height from 0 (front) to 1 (back). */
  stands: [x: number, y: number, rise: number][][]
  /** The outline of each building, with its height in metres. */
  buildings: { height: number; outline: [x: number, y: number][] }[]
}

/** What the lap chart and the tyre chart are given. */
export type ChartProps = {
  race: RaceData
  /** The frame at the current playback time; nothing later is drawn. */
  index: number
  selectedDriver: string | null
  onClickDriver: (code: string) => void
  onSeek: (time: number) => void
}

/** How the track view is drawn: with the scenery around it, or the bare track. */
export type TrackStyle = 'scenic' | 'simple'
