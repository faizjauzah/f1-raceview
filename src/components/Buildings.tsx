import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { acrossTrack } from '@/lib/scenery'
import type { Land, Layout, Place } from '@/lib/scenery'

const COLORS = ['#6b7280', '#7a7470', '#5f6a75', '#78787f'].map((color) => new THREE.Color(color))
/** The size of one window with the wall around it, in scene units. */
const WINDOW_WIDTH = 0.4
const WINDOW_HEIGHT = 0.36
/** The clear area around the track, in half widths of it: fully clear, and where it ends. */
const CLEAR = 1.5
const CLEAR_END = 3.6
/** How much of a building stays visible in front of the track. */
const GHOST = 0.07
/** In the follow view, the track further away than this does not open up the buildings. */
const FOLLOW_REACH = 45

/** All buildings in one mesh. Walls and roofs face outwards. */
function buildingGeometry(buildings: Layout['buildings'], land: Land) {
  const vertices: number[] = []
  const uvs: number[] = []
  const colors: number[] = []
  buildings.forEach(({ height, outline }, number) => {
    const signed = outline.reduce((sum, a, index) => {
      const b = outline[(index + 1) % outline.length]
      return sum + a.x * b.z - b.x * a.z
    }, 0)
    const corners = signed > 0 ? outline : [...outline].reverse()
    const levels = corners.map(({ x, z }) => land.height(x, z))
    // Level, unless that would make its low side more than twice as high: then the roof slopes too.
    const mean = levels.reduce((sum, level) => sum + level, 0) / levels.length
    const tops = levels.map(
      (level) => THREE.MathUtils.clamp(mean, level - height * 0.4, level + height) + height,
    )
    const color = COLORS[number % COLORS.length]
    let along = 0
    corners.forEach((a, index) => {
      const next = (index + 1) % corners.length
      const b = corners[next]
      const [aLow, bLow] = [levels[index] - 0.2, levels[next] - 0.2]
      const end = along + Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / WINDOW_WIDTH))
      const [aTop, bTop] = [tops[index], tops[next]]
      vertices.push(a.x, aTop, a.z, b.x, bLow, b.z, a.x, aLow, a.z)
      vertices.push(a.x, aTop, a.z, b.x, bTop, b.z, b.x, bLow, b.z)
      const [aRow, bRow] = [(aLow - aTop) / WINDOW_HEIGHT, (bLow - bTop) / WINDOW_HEIGHT]
      uvs.push(along, 0, end, bRow, along, aRow, along, 0, end, 0, end, bRow)
      for (let vertex = 0; vertex < 6; vertex += 1) colors.push(color.r, color.g, color.b)
      along = end
    })
    const flat = corners.map(({ x, z }) => new THREE.Vector2(x, z))
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
      for (const corner of [a, c, b]) {
        vertices.push(corners[corner].x, tops[corner], corners[corner].z)
        uvs.push(0, 0)
        colors.push(color.r, color.g, color.b)
      }
    }
  })
  const buffer = new THREE.BufferGeometry()
  buffer.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  buffer.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  buffer.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  buffer.computeVertexNormals()
  return buffer
}

/** One window in a wall. The wall is white, so that it takes the colour of its building. */
function windowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 16
  canvas.height = 16
  const context = canvas.getContext('2d')
  if (context) {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, 16, 16)
    context.fillStyle = '#8d949e'
    context.fillRect(3, 4, 10, 8)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = 4
  return texture
}

/** A wide band over the track and the pit lane, strongest in the middle. */
function bandGeometry({ points, halfWidth, lane }: Layout) {
  const vertices: number[] = []
  const strengths: number[] = []
  const add = (line: (Place & { y: number })[], closed: boolean) => {
    const rows = line.map((point, index) => {
      const across = acrossTrack(line, index, closed)
      return [-CLEAR_END, -CLEAR, CLEAR, CLEAR_END].map((reach) => [
        point.x + across.x * reach * halfWidth,
        point.y,
        point.z + across.z * reach * halfWidth,
      ])
    })
    const strength = [0, 1, 1, 0]
    for (let index = 0; index < line.length - (closed ? 0 : 1); index += 1) {
      const [from, to] = [rows[index], rows[(index + 1) % line.length]]
      for (let part = 0; part < 3; part += 1) {
        vertices.push(...from[part], ...to[part], ...to[part + 1])
        vertices.push(...to[part + 1], ...from[part + 1], ...from[part])
        const [a, b] = [strength[part], strength[part + 1]]
        strengths.push(a, a, b, b, b, a)
      }
    }
  }
  add(points, true)
  if (lane) add(lane.drawn, false)
  const buffer = new THREE.BufferGeometry()
  buffer.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  buffer.setAttribute('strength', new THREE.Float32BufferAttribute(strengths, 1))
  return buffer
}

/**
 * A picture of where the track is on the screen: how clear each pixel must be, and how far away the
 * track is there. The buildings read it to fade where they stand in front of the track.
 */
function makeTrackMask(layout: Layout) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })
  const reach = { value: 0 }
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    // Where two parts of the track cover the same pixel, the strongest and the furthest one count.
    blending: THREE.CustomBlending,
    blendEquation: THREE.MaxEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    uniforms: { reach },
    vertexShader: `
      attribute float strength;
      varying float vStrength;
      varying float vDistance;
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        vStrength = strength;
        vDistance = -seen.z;
        gl_Position = projectionMatrix * seen;
      }
    `,
    fragmentShader: `
      uniform float reach;
      varying float vStrength;
      varying float vDistance;
      void main() {
        float near = 1.0 - smoothstep(reach * 0.6, reach, vDistance);
        gl_FragColor = vec4(smoothstep(0.0, 1.0, vStrength) * near, vDistance * step(0.001, near), 0.0, 1.0);
      }
    `,
  })
  const band = new THREE.Mesh(bandGeometry(layout), material)
  band.frustumCulled = false
  const scene = new THREE.Scene()
  scene.add(band)
  const size = { value: new THREE.Vector2(1, 1) }
  const draw = (gl: THREE.WebGLRenderer, camera: THREE.Camera, follow: boolean) => {
    gl.getDrawingBufferSize(size.value)
    // Half the size is enough for soft edges.
    const [width, height] = size.value.toArray().map((pixels) => Math.ceil(pixels / 2))
    if (target.width !== width || target.height !== height) target.setSize(width, height)
    reach.value = follow ? FOLLOW_REACH : 1e4
    gl.setRenderTarget(target)
    gl.render(scene, camera)
    gl.setRenderTarget(null)
  }
  return { target, size, material, band, draw }
}

type TrackMask = ReturnType<typeof makeTrackMask>

/**
 * The buildings are drawn twice: first all that is solid, then faintly what covers the track. So
 * the order in which they are drawn never shows.
 */
function buildingMaterial(mask: TrackMask, map: THREE.Texture, ghost: boolean) {
  const material = new THREE.MeshLambertMaterial({
    map,
    vertexColors: true,
    transparent: ghost,
    depthWrite: !ghost,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.trackMask = { value: mask.target.texture }
    shader.uniforms.screenSize = mask.size
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vAway;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvAway = -mvPosition.z;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D trackMask;
        uniform vec2 screenSize;
        varying float vAway;`,
      )
      .replace(
        '#include <map_fragment>',
        `vec2 track = texture2D(trackMask, gl_FragCoord.xy / screenSize).rg;
        float clear = track.r * smoothstep(0.0, 0.5, track.g - vAway);
        ${ghost ? `if (clear < 0.01) discard;\ndiffuseColor.a = mix(1.0, ${GHOST}, clear);` : 'if (clear >= 0.01) discard;'}
        #include <map_fragment>`,
      )
  }
  material.customProgramCacheKey = () => (ghost ? 'building-ghost' : 'building-solid')
  return material
}

function build(layout: Layout, land: Land) {
  const mask = makeTrackMask(layout)
  const windows = windowTexture()
  return {
    mask,
    windows,
    geometry: buildingGeometry(layout.buildings, land),
    solid: buildingMaterial(mask, windows, false),
    ghost: buildingMaterial(mask, windows, true),
  }
}

type BuildingsProps = {
  layout: Layout
  land: Land
  visible: boolean
  /** Whether the camera follows a car, close to the ground. */
  follow: boolean
}

/** The real buildings around the circuit. They fade where they would hide the track. */
export function Buildings({ layout, land, visible, follow }: BuildingsProps) {
  const parts = useMemo(() => build(layout, land), [layout, land])

  useEffect(
    () => () => {
      const { mask, ...own } = parts
      for (const part of [...Object.values(own), mask.target, mask.material, mask.band.geometry]) {
        part.dispose()
      }
    },
    [parts],
  )

  useFrame(({ gl, camera }) => {
    if (visible) parts.mask.draw(gl, camera, follow)
  })

  return (
    <>
      <mesh geometry={parts.geometry} material={parts.solid} />
      <mesh geometry={parts.geometry} material={parts.ghost} />
    </>
  )
}
