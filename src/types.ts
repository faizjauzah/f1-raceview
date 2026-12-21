export type RaceMeta = {
  id: string
  year: number
  round: number
  name: string
  circuitName: string
  country: string
  totalLaps: number
  file: string
  warnings?: DataWarning[]
}

export type DataWarning = 'track-shape' | 'car-positions'

export type TrackPoint = [number, number, number]

export type Corner = {
  n: string
  x: number
  y: number
  z: number
  at: number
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

export type StatusInterval = {
  start: number
  end: number
  status: number
}

export type RaceData = {
  version: number
  meta: RaceMeta
  time: {
    start: string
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
  /** Derived in the browser when the race loads; not in the race file. */
  retirements: Retirement[]
  status: StatusInterval[]
}

export type HighlightEvent =
  | { kind: 'overtake'; event: Overtake }
  | { kind: 'pit'; event: PitStop }
  | { kind: 'retirement'; event: Retirement }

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
