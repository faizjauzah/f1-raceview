import type { DriverData } from '@/types'

export function isActive(driver: DriverData, time: number) {
  return time >= driver.first && time <= driver.last
}

/** True only once the car has retired, so the replay does not reveal it early. */
export function isOut(driver: DriverData, time: number) {
  return time > driver.last
}
