import { X } from 'lucide-react'
import { NO_REPLAY_REASONS } from '@/lib/data'
import type { ListedRace } from '@/types'

/** Tells the viewer why the race their link names is not the one on the screen. */
export function NoReplayNotice({
  race,
  onDismiss,
}: {
  race: ListedRace | null
  onDismiss: () => void
}) {
  return (
    // Always mounted, so screen readers announce the notice when it appears.
    <div role="status">
      {race?.noReplay ? (
        <div className="flex items-center justify-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-1 text-xs text-zinc-200">
          <p>
            <span className="font-medium">
              {race.name} {race.year} has no replay
            </span>
            : {NO_REPLAY_REASONS[race.noReplay]}. This is the latest race instead.
          </p>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notice"
            className="flex size-8 shrink-0 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 sm:size-6"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  )
}
