import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { Land, Layout } from '@/lib/scenery'
import { fadingMaterials } from '@/lib/trackMask'
import type { TrackMask } from '@/lib/trackMask'

const COLORS = ['#6b7280', '#7a7470', '#5f6a75', '#78787f'].map((color) => new THREE.Color(color))
/** The size of one window with the wall around it, in scene units. */
const WINDOW_WIDTH = 0.4
const WINDOW_HEIGHT = 0.36
/** How much of a building stays visible in front of the track. */
const GHOST = 0.07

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

function build(layout: Layout, land: Land, mask: TrackMask) {
  const windows = windowTexture()
  const [solid, ghost] = fadingMaterials(mask, 'around', GHOST, { map: windows, vertexColors: true })
  return { windows, geometry: buildingGeometry(layout.buildings, land), solid, ghost }
}

type BuildingsProps = {
  layout: Layout
  land: Land
  mask: TrackMask
}

/** The real buildings around the circuit. They fade where they would hide the track. */
export function Buildings({ layout, land, mask }: BuildingsProps) {
  const parts = useMemo(() => build(layout, land, mask), [layout, land, mask])

  useEffect(
    () => () => {
      for (const part of Object.values(parts)) part.dispose()
    },
    [parts],
  )

  return (
    <>
      <mesh geometry={parts.geometry} material={parts.solid} />
      <mesh geometry={parts.geometry} material={parts.ghost} />
    </>
  )
}
