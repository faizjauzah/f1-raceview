import type { DriverData, RaceData, Stint } from '@/types'
import { isOut } from './drivers.ts'

/** A stint as far as it is known at a frame. */
export type TyreBar = Pick<Stint, 'tyre' | 'firstLap' | 'lastLap' | 'tyreAge'>

/** A driver's row; without bars when the driver never started or the feed has no stints. */
export type TyreRow = { driver: DriverData; position: number; out: boolean; bars: TyreBar[] }

function tyreBars(driver: DriverData, index: number, step: number): TyreBar[] {
  // The car never moved, yet the feed can still give it the set it stood on.
  if (driver.last === 0) return []
  // The lap counter can move on after the car has stopped for good.
  const lap = driver.lap[Math.min(index, Math.floor(driver.last / step))]
  const fitted = driver.stints.filter((stint) => stint.fitted <= index * step)
  return fitted.map(({ tyre, firstLap, lastLap, tyreAge }, i) => ({
    tyre,
    firstLap,
    // The set in use goes up to the lap in progress; its real last lap would give the stop away.
    // A car can leave the pits before its lap counter moves on to the first lap of the new set.
    lastLap: i < fitted.length - 1 ? lastLap : Math.max(firstLap, lap),
    tyreAge,
  }))
}

/** The tyre chart at a frame: running drivers by race position, then those who are out. */
export function tyreRows(race: RaceData, index: number): TyreRow[] {
  const { step } = race.time
  return race.drivers
    .map((driver) => ({
      driver,
      position: driver.pos[index],
      out: isOut(driver, index * step),
      bars: tyreBars(driver, index, step),
    }))
    .sort((a, b) => Number(a.out) - Number(b.out) || a.position - b.position)
}
