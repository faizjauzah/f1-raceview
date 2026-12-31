import { useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

type CompassProps = {
  /** The part that turns, which CompassNeedle keeps on north. */
  dialRef: RefObject<SVGSVGElement | null>
  /** Turns the view north, or null in the follow view, whose camera the viewer does not move. */
  onClick: (() => void) | null
  className: string
}

/** The dial beside the track card. */
export function Compass({ dialRef, onClick, className }: CompassProps) {
  return (
    <button
      type="button"
      data-testid="compass"
      aria-label="Turn the view north"
      title="Turn the view north (N)"
      disabled={!onClick}
      onClick={() => onClick?.()}
      className={`pointer-events-auto relative size-10 shrink-0 rounded-full border border-zinc-800/70 text-zinc-300 backdrop-blur enabled:hover:border-zinc-600 enabled:hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:pointer-events-none pointer-coarse:before:absolute pointer-coarse:before:-inset-1 ${className}`}
    >
      <svg ref={dialRef} viewBox="0 0 40 40" aria-hidden="true" className="size-full">
        <text x="20" y="10.5" textAnchor="middle" className="fill-current text-[9px] font-semibold">
          N
        </text>
        <path d="M20 12.5 L23.5 22 H16.5 Z" className="fill-red-500" />
        <path d="M20 31.5 L23.5 22 H16.5 Z" className="fill-zinc-500" />
      </svg>
    </button>
  )
}

/** Turns the dial with the camera of any view. It goes inside the canvas, after the cameras. */
export function CompassNeedle({ dialRef }: Pick<CompassProps, 'dialRef'>) {
  const right = useRef(new THREE.Vector3())
  const shown = useRef('')

  // Straight on the element, because the camera can turn in every rendered frame.
  useFrame(({ camera }) => {
    if (!dialRef.current) return
    // The camera's right stays level, so it gives a direction when looking straight down too.
    const { x, z } = right.current.set(1, 0, 0).applyQuaternion(camera.quaternion)
    const degrees = Math.round((Math.atan2(-z, x) * 1800) / Math.PI) / 10
    const rotate = `rotate(${degrees}deg)`
    if (rotate === shown.current) return
    shown.current = rotate
    dialRef.current.style.transform = rotate
  })

  return null
}
