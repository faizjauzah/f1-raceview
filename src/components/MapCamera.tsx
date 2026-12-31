import { useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { Ref } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  approach,
  dragGround,
  eyeOf,
  faceNorth,
  FLAT,
  moveBy,
  overviewPose,
  pickGround,
  poseBetween,
  project,
  trackBounds,
  trackSurface,
  turnBy,
  turnDistance,
  zoomAbout,
} from '@/lib/camera'
import type { CameraMode, Pose, ViewPoint } from '@/lib/camera'
import type { ScenePoint, SceneTransform } from '@/lib/scene'
import type { HighlightEvent, RaceData } from '@/types'

export type MapCameraHandle = {
  /** Shows the whole circuit. */
  overview: () => void
  /** Zooms on the middle of the view; below 1 is closer. */
  zoom: (factor: number) => void
  /** Turns the view until north is up, in the same place. */
  northUp: () => void
  /** Goes to the next turn along the lap, or the previous one. */
  nextTurn: (direction: 1 | -1) => void
  /** Goes to a turn, by its place in the circuit's list of corners. */
  goToTurn: (index: number) => void
}

/** How fast the camera catches up, per second: right behind a hand, or in a glide under a second. */
const HAND_PACE = 20
const GLIDE_PACE = 6
/** Turning is always this soft: it hides the jitter of a hand and runs on a little after it. */
const TURN_PACE = 6
/** Pixels two fingers move apart or together before they zoom; less is tremble while turning. */
const PINCH_START = 12
/** Pixels a pointer moves before a press is a drag, so a shaky click stays a click. */
const DRAG_START = 4
/** An event nearer to the edge of the view than this counts as out of view. */
const IN_VIEW = 0.85
/** How far in front of a chase camera the middle of its view is taken to be. */
const CHASE_REACH = 10

type MapCameraProps = {
  ref: Ref<MapCameraHandle>
  race: RaceData
  transform: SceneTransform
  /** The centre line of the track. */
  centre: ScenePoint[]
  mode: CameraMode
  highlight: HighlightEvent | null
  /** Called with a turn's number when the camera goes to it, and with null when it moves on. */
  onTurn: (turn: string | null) => void
}

type View = {
  race: RaceData | null
  mode: 'free' | 'top'
  /** Where the camera is, and where it is going. */
  pose: Pose
  goal: Pose
  /** Whether the goal is the whole circuit, which depends on the shape of the canvas. */
  overview: boolean
  pace: number
  /** The tilt to go back to after the top-down view. */
  tilt: number
  /** The turn the camera went to last, until it moves elsewhere. */
  turn: number | null
  followed: boolean
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The camera of the free and top-down views, which moves over the circuit like over a map. */
export function MapCamera({
  ref,
  race,
  transform,
  centre,
  mode,
  highlight,
  onTurn,
}: MapCameraProps) {
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)
  const element = useThree((state) => state.events.connected ?? state.gl.domElement) as HTMLElement
  const aspect = size.width / size.height
  const surface = useMemo(() => trackSurface(centre), [centre])
  const bounds = useMemo(() => trackBounds(centre), [centre])
  const corners = useMemo(
    () =>
      race.track.corners.map(({ x, y, z }) => {
        const [sceneX, sceneY, sceneZ] = transform.point([x, y, z])
        return { x: sceneX, y: sceneY, z: sceneZ }
      }),
    [race.track, transform],
  )
  const view = useRef<View>(null)
  view.current ??= {
    race: null,
    mode: 'free',
    pose: overviewPose('free', aspect),
    goal: overviewPose('free', aspect),
    overview: true,
    pace: GLIDE_PACE,
    tilt: overviewPose('free', aspect).polar,
    turn: null,
    followed: false,
  }

  const actions = useMemo(() => {
    const state = view.current!
    const glide = (goal: Pose, turn: number | null) => {
      state.goal = goal
      state.pace = GLIDE_PACE
      state.overview = false
      state.turn = turn
      onTurn(turn === null ? null : race.track.corners[turn].n)
    }
    const goToTurn = (index: number) => {
      const target = corners[index]
      if (!target || mode === 'follow') return
      glide({ ...state.goal, target, distance: turnDistance(transform.scale, aspect) }, index)
    }
    return {
      /** Hands the camera over to the viewer, from where it is now. */
      take: () => {
        if (state.pace === GLIDE_PACE) {
          state.goal = { ...state.pose, polar: state.mode === 'top' ? FLAT : state.pose.polar }
        }
        state.pace = HAND_PACE
        state.overview = false
        if (state.turn !== null) onTurn(null)
        state.turn = null
      },
      glide,
      goToTurn,
      overview: () => {
        if (mode === 'follow') return
        glide(overviewPose(mode, aspect), null)
        state.overview = true
        state.tilt = overviewPose('free', aspect).polar
      },
      northUp: () => {
        // The overview faces north already.
        if (mode === 'follow' || state.overview) return
        glide(faceNorth(state.goal, surface), state.turn)
      },
      nextTurn: (direction: 1 | -1) => {
        const count = corners.length
        if (count === 0) return
        if (state.turn !== null) {
          goToTurn((state.turn + direction + count) % count)
        } else if (state.overview) {
          goToTurn(direction > 0 ? 0 : count - 1)
        } else {
          const { x, z } = state.goal.target
          const away = corners.map((corner) => Math.hypot(corner.x - x, corner.z - z))
          goToTurn(away.indexOf(Math.min(...away)))
        }
      },
      zoom: (factor: number) => {
        if (mode === 'follow') return
        glide(zoomAbout(state.goal, null, factor, bounds, surface), null)
      },
    }
  }, [race, corners, transform, mode, aspect, bounds, surface, onTurn])

  useImperativeHandle(ref, () => actions, [actions])

  // An event outside the view would be missed, so the camera slides to it.
  const shown = useRef(highlight)
  useEffect(() => {
    if (shown.current === highlight) return
    shown.current = highlight
    if (!highlight || mode === 'follow') return
    const { goal } = view.current!
    const [x, y, z] = transform.point([highlight.event.x, highlight.event.y, highlight.event.z])
    const at = project(goal, { x, y, z }, aspect)
    if (at && Math.abs(at.x) < IN_VIEW && Math.abs(at.y) < IN_VIEW) return
    actions.glide({ ...goal, target: { x, y, z } }, null)
  }, [highlight, mode, transform, aspect, actions])

  useEffect(() => {
    if (mode === 'follow') return
    const state = view.current!
    const pointers = new Map<number, { x: number; y: number }>()
    let dragging = false
    let pressed = { x: 0, y: 0 }
    let turning = false
    let pinching = false
    /** How far apart the two fingers were when the second one came down. */
    let grip = 0

    const place = ({ x, y }: { x: number; y: number }): ViewPoint => {
      const box = element.getBoundingClientRect()
      return {
        x: ((x - box.left) / box.width) * 2 - 1,
        y: 1 - ((y - box.top) / box.height) * 2,
      }
    }
    const zoomAt = (at: { x: number; y: number }, factor: number) => {
      const anchor = pickGround(state.pose, place(at), aspect, surface)
      state.goal = zoomAbout(state.goal, anchor, factor, bounds, surface)
    }
    const rotate = (x: number, y: number) => {
      const full = (Math.PI * 2) / element.clientHeight
      state.goal = turnBy(state.goal, -x * full, state.mode === 'top' ? 0 : -y * full, surface)
    }

    const onDown = (event: PointerEvent) => {
      if (pointers.size === 0) {
        dragging = false
        pressed = { x: event.clientX, y: event.clientY }
        turning = event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        grip = Math.hypot(a.x - b.x, a.y - b.y)
        pinching = false
      }
    }
    const onMove = (event: PointerEvent) => {
      const last = pointers.get(event.pointerId)
      if (!last) return
      // The button was let go where the page could not see it.
      if (event.pointerType === 'mouse' && event.buttons === 0) {
        pointers.delete(event.pointerId)
        return
      }
      const now = { x: event.clientX, y: event.clientY }
      if (!dragging) {
        const moved = Math.hypot(now.x - pressed.x, now.y - pressed.y)
        if (pointers.size === 1 && moved < DRAG_START) return
        dragging = true
      }
      actions.take()
      pointers.set(event.pointerId, now)
      if (pointers.size === 1) {
        if (turning) {
          rotate(now.x - last.x, now.y - last.y)
          return
        }
        const from = place(last)
        const to = place(now)
        const step = { x: to.x - from.x, y: to.y - from.y }
        const ground = dragGround(state.pose, from, step, aspect, surface)
        state.goal = moveBy(state.goal, { x: -ground.x, z: -ground.z }, bounds, surface)
        return
      }
      // Two fingers: their spread zooms, and the point between them turns the view.
      const other = [...pointers].find(([id]) => id !== event.pointerId)![1]
      const spread = Math.hypot(last.x - other.x, last.y - other.y)
      const apart = Math.hypot(now.x - other.x, now.y - other.y)
      if (pinching) {
        const middle = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 }
        zoomAt(middle, spread / Math.max(1, apart))
      }
      pinching ||= Math.abs(apart - grip) > PINCH_START
      rotate((now.x - last.x) / 2, (now.y - last.y) / 2)
    }
    const onUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId)
    }
    // A drag that ends on a car or a turn is not a click on it.
    const onClick = (event: MouseEvent) => {
      if (!dragging) return
      dragging = false
      event.stopPropagation()
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (event.deltaY === 0) return
      actions.take()
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 33
      // A pinch on a trackpad arrives as a wheel with Ctrl held, in much smaller steps.
      const speed = event.ctrlKey ? 0.01 : 0.002
      const delta = Math.max(-100, Math.min(100, event.deltaY * pixels))
      const step = Math.max(-0.25, Math.min(0.25, delta * speed))
      zoomAt({ x: event.clientX, y: event.clientY }, Math.exp(step))
    }
    const onMenu = (event: Event) => event.preventDefault()

    element.addEventListener('pointerdown', onDown)
    element.addEventListener('click', onClick, true)
    element.addEventListener('wheel', onWheel, { passive: false })
    element.addEventListener('contextmenu', onMenu)
    // On the window, so a drag goes on outside the canvas.
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      element.removeEventListener('pointerdown', onDown)
      element.removeEventListener('click', onClick, true)
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('contextmenu', onMenu)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [element, mode, aspect, bounds, surface, actions])

  // Before the other frame callbacks, which place labels and fade the scenery for this camera.
  useFrame((_, delta) => {
    const state = view.current!
    if (state.race !== race) {
      // Every race starts from the whole circuit, also when it loads in the follow view.
      const map = mode === 'follow' ? state.mode : mode
      state.race = race
      state.mode = map
      state.overview = true
      state.turn = null
      onTurn(null)
      state.goal = overviewPose(map, aspect)
      state.pose = state.goal
      state.tilt = overviewPose('free', aspect).polar
    }
    if (mode === 'follow') {
      state.followed = true
      return
    }
    if (state.followed) {
      const ahead = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(CHASE_REACH)
      state.pose = poseBetween(camera.position, ahead.add(camera.position))
      state.pace = GLIDE_PACE
      state.followed = false
    }
    if (state.mode !== mode) {
      if (mode === 'top') state.tilt = state.goal.polar
      state.goal = { ...state.goal, polar: mode === 'top' ? FLAT : state.tilt }
      state.mode = mode
      state.pace = GLIDE_PACE
    }
    if (state.overview) state.goal = overviewPose(mode, aspect)
    const glides = state.pace === GLIDE_PACE
    const still = glides && reducedMotion()
    const share = still ? 1 : 1 - Math.exp(-state.pace * delta)
    const turned = still ? 1 : 1 - Math.exp(-TURN_PACE * delta)
    state.pose = approach(state.pose, state.goal, share, turned, surface)
    const { x, y, z } = eyeOf(state.pose)
    const { target } = state.pose
    camera.position.set(x, y, z)
    camera.lookAt(target.x, target.y, target.z)
  }, -1)

  return null
}
