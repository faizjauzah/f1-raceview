import type { RaceData } from '@/types'
import { momentAt } from './sunlight.ts'

/** The time of day at the circuit at a playback time, as 24-hour hours and minutes. */
export function localTime(
  time: Pick<RaceData['time'], 'start' | 'gmtOffset'>,
  playbackTime: number,
): string {
  // Read as UTC once the offset is in it, so the viewer's own time zone plays no part.
  const shifted = new Date(momentAt(time, playbackTime) + time.gmtOffset * 1000)
  return shifted.toISOString().slice(11, 16)
}
