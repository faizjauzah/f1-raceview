import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { Land, Layout } from '@/lib/scenery'
import type { Light } from '@/lib/sunlight'
import { fadingMaterials } from '@/lib/trackMask'
import type { TrackMask } from '@/lib/trackMask'

const COLORS = ['#6b7280', '#7a7470', '#5f6a75', '#78787f'].map((color) => new THREE.Color(color))
/** The size of one window with the wall around it, in scene units. */
const WINDOW_WIDTH = 0.4
const WINDOW_HEIGHT = 0.36
/** How much of a building stays visible in front of the track. */
const GHOST = 0.07
/** The picture of the lit windows holds this many in both directions, and then repeats. */
const LIT_WINDOWS = 16
/** The share of the windows with a light on at night, and how bright they are. */
const LIT_SHARE = 0.3
const LIT_STRENGTH = 1.1
const LIT_COLORS = ['#ffd9a0', '#ffe9c9', '#f4c27a', '#cfe0ff']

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
    // Starts at another window for each building, so that not all have the same lights on.
    const [first, row] = [number * 5, (number * 7) % LIT_WINDOWS]
    let along = first
    corners.forEach((a, index) => {
      const next = (index + 1) % corners.length
      const b = corners[next]
      const [aLow, bLow] = [levels[index] - 0.2, levels[next] - 0.2]
      const end = along + Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / WINDOW_WIDTH))
      const [aTop, bTop] = [tops[index], tops[next]]
      vertices.push(a.x, aTop, a.z, b.x, bLow, b.z, a.x, aLow, a.z)
      vertices.push(a.x, aTop, a.z, b.x, bTop, b.z, b.x, bLow, b.z)
      const [aRow, bRow] = [(aLow - aTop) / WINDOW_HEIGHT, (bLow - bTop) / WINDOW_HEIGHT]
      uvs.push(along, row, end, row + bRow, along, row + aRow)
      uvs.push(along, row, end, row, end, row + bRow)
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

/** Which windows have a light on at night. The choice means nothing, and is the same on every visit. */
function litTexture() {
  const pixels = 16
  const canvas = document.createElement('canvas')
  canvas.width = pixels * LIT_WINDOWS
  canvas.height = pixels * LIT_WINDOWS
  const context = canvas.getContext('2d')
  if (context) {
    context.fillStyle = '#000000'
    context.fillRect(0, 0, canvas.width, canvas.height)
    for (let index = 0; index < LIT_WINDOWS ** 2; index += 1) {
      const chance = Math.abs(Math.sin(index * 91.7 + 3.1) * 24634.6345) % 1
      if (chance > LIT_SHARE) continue
      context.fillStyle = LIT_COLORS[Math.floor((chance / LIT_SHARE) * LIT_COLORS.length)]
      context.fillRect(
        (index % LIT_WINDOWS) * pixels + 3,
        Math.floor(index / LIT_WINDOWS) * pixels + 4,
        10,
        8,
      )
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(1 / LIT_WINDOWS, 1 / LIT_WINDOWS)
  texture.anisotropy = 4
  return texture
}

function build(layout: Layout, land: Land, mask: TrackMask) {
  const windows = windowTexture()
  const lit = litTexture()
  const [solid, ghost] = fadingMaterials(mask, 'around', GHOST, {
    map: windows,
    vertexColors: true,
    emissive: '#ffffff',
    emissiveMap: lit,
    emissiveIntensity: 0,
  })
  return { windows, lit, geometry: buildingGeometry(layout.buildings, land), solid, ghost }
}

type BuildingMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>

type BuildingsProps = {
  layout: Layout
  land: Land
  mask: TrackMask
  /** The light of the current frame. */
  lightRef: RefObject<Light | null>
}

/** The real buildings around the circuit. They fade where they would hide the track. */
export function Buildings({ layout, land, mask, lightRef }: BuildingsProps) {
  const parts = useMemo(() => build(layout, land, mask), [layout, land, mask])

  const solid = useRef<BuildingMesh>(null)
  const ghost = useRef<BuildingMesh>(null)

  useEffect(
    () => () => {
      for (const part of Object.values(parts)) part.dispose()
    },
    [parts],
  )

  useFrame(() => {
    const strength = (lightRef.current?.floodlighting ?? 0) * LIT_STRENGTH
    for (const mesh of [solid.current, ghost.current]) {
      if (mesh) mesh.material.emissiveIntensity = strength
    }
  })

  return (
    <>
      <mesh ref={solid} geometry={parts.geometry} material={parts.solid} castShadow receiveShadow />
      <mesh ref={ghost} geometry={parts.geometry} material={parts.ghost} receiveShadow />
    </>
  )
}
