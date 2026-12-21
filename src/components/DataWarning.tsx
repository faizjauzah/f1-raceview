import { useState } from 'react'
import { TriangleAlert, X } from 'lucide-react'
import type { RaceMeta } from '@/types'

const MESSAGES = {
  'track-shape':
    'Track shape is unreliable: the source position feed is faulty, so the circuit outline is distorted.',
  'car-positions': 'Car positions jump: some cars’ position feed freezes while they are moving.',
} as const

/** Tells the viewer about known faults in this race's source data. */
export function DataWarning({ meta }: { meta: RaceMeta }) {
  const [dismissed, setDismissed] = useState<string | null>(null)
  const show = meta.warnings?.length && dismissed !== meta.id
  return (
    // Always mounted, so screen readers announce a warning when the race changes.
    <div role="status" className="pointer-events-auto max-w-xs">
      {show ? (
        <div className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-950/80 py-2 pl-3 pr-1 text-[11px] leading-snug text-amber-100 backdrop-blur">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-400" />
          <div className="space-y-1">
            <div className="font-medium">Data warning</div>
            {meta.warnings?.map((warning) => (
              <p key={warning}>{MESSAGES[warning]}</p>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setDismissed(meta.id)}
            aria-label="Dismiss data warning"
            className="flex size-6 shrink-0 items-center justify-center rounded text-amber-300 hover:bg-amber-900/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  )
}
