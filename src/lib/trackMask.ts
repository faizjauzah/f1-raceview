import * as THREE from 'three'
import { acrossTrack, LANE_WIDTH } from '@/lib/scenery'
import type { Layout, Place } from '@/lib/scenery'

/** The clear area around the track, in half widths of it: fully clear, and where it ends. */
const CLEAR = 1.5
const CLEAR_END = 3.6
/** Where the soft edge beside the road and the pit lane ends, in half widths of each. */
const ROAD_END = 1.08
/** In the follow view, the track further away than this does not open up the scenery. */
const FOLLOW_REACH = 45

/**
 * What a piece of scenery fades for: the road and the pit lane themselves, or also a wide area
 * around them.
 */
export type FadeArea = 'road' | 'around'

/** A band along the track and the pit lane, strongest in the middle. */
function bandGeometry(
  { points, halfWidth, lane }: Layout,
  clear: number,
  end: number,
  laneHalfWidth: number,
) {
  const vertices: number[] = []
  const strengths: number[] = []
  const add = (line: (Place & { y: number })[], closed: boolean, wide: number) => {
    const rows = line.map((point, index) => {
      const across = acrossTrack(line, index, closed)
      return [-end, -clear, clear, end].map((reach) => [
        point.x + across.x * reach * wide,
        point.y,
        point.z + across.z * reach * wide,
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
  add(points, true, halfWidth)
  if (lane) add(lane.drawn, false, laneHalfWidth)
  const buffer = new THREE.BufferGeometry()
  buffer.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  buffer.setAttribute('strength', new THREE.Float32BufferAttribute(strengths, 1))
  return buffer
}

/** Draws a band as how clear each pixel must be, and how far away the band is there. */
function bandMaterial(reach: { value: number }, area: FadeArea) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    // A road behind a hill stays hidden, so nothing in front of that hill has to fade for it.
    depthTest: area === 'road',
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
        vec2 band = vec2(smoothstep(0.0, 1.0, vStrength) * near, vDistance * step(0.001, near));
        gl_FragColor = ${area === 'road' ? 'vec4(0.0, 0.0, band)' : 'vec4(band, 0.0, 0.0)'};
      }
    `,
  })
}

/**
 * A picture of where the track is on the screen, drawn again for every frame. The scenery reads it
 * to fade where it stands in front of the track. Red and green are for the wide area around the
 * track, blue and alpha for the road itself.
 */
export function makeTrackMask(layout: Layout, land: THREE.BufferGeometry) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType })
  const reach = { value: 0 }
  const ground = new THREE.MeshBasicMaterial({ colorWrite: false })
  const bands = [
    new THREE.Mesh(
      bandGeometry(layout, CLEAR, CLEAR_END, layout.halfWidth),
      bandMaterial(reach, 'around'),
    ),
    new THREE.Mesh(
      bandGeometry(layout, 1, ROAD_END, layout.halfWidth * LANE_WIDTH),
      bandMaterial(reach, 'road'),
    ),
  ]
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(land, ground), ...bands)
  for (const mesh of scene.children) mesh.frustumCulled = false
  const size = { value: new THREE.Vector2(1, 1) }
  return {
    texture: target.texture,
    size,
    draw: (gl: THREE.WebGLRenderer, camera: THREE.Camera, follow: boolean) => {
      gl.getDrawingBufferSize(size.value)
      // Half the size is enough for soft edges.
      const [width, height] = size.value.toArray().map((pixels) => Math.ceil(pixels / 2))
      if (target.width !== width || target.height !== height) target.setSize(width, height)
      reach.value = follow ? FOLLOW_REACH : 1e4
      gl.setRenderTarget(target)
      gl.render(scene, camera)
      gl.setRenderTarget(null)
    },
    /** The land belongs to the scenery, which disposes of it. */
    dispose: () => {
      target.dispose()
      ground.dispose()
      for (const { geometry, material } of bands) {
        geometry.dispose()
        material.dispose()
      }
    },
  }
}

export type TrackMask = ReturnType<typeof makeTrackMask>

/** How clear a pixel must be, as the body of a function of its place in the picture. */
const CLEARNESS: Record<FadeArea, string> = {
  around: `
    vec2 track = texture2D(trackMask, at).rg;
    return track.r * smoothstep(0.0, 0.5, track.g - vAway);`,
  // A thin wall is close to the road, so it needs a finer distance. Mixing the distances of the
  // road and of the empty space beside it would give steps, so this mixes four results instead.
  road: `
    ivec2 last = textureSize(trackMask, 0) - 1;
    vec2 place = at * vec2(last + 1) - 0.5;
    ivec2 first = ivec2(floor(place));
    vec2 part = fract(place);
    vec4 clear;
    for (int corner = 0; corner < 4; corner++) {
      ivec2 texel = clamp(first + ivec2(corner % 2, corner / 2), ivec2(0), last);
      vec2 road = texelFetch(trackMask, texel, 0).ba;
      // The picture is less exact far away, so there the road must be further behind.
      clear[corner] = road.r * smoothstep(0.0, 0.1, road.g - vAway - 0.02 - vAway * 0.0008);
    }
    vec2 rows = mix(clear.xz, clear.yw, part.x);
    return mix(rows.x, rows.y, part.y);`,
}

/**
 * The two materials of a mesh that fades in front of the track. It is drawn twice: first all that
 * is solid, then faintly what covers the track. So the order in which it is drawn never shows.
 */
export function fadingMaterials(
  mask: TrackMask,
  area: FadeArea,
  /** How much stays visible in front of the track. */
  opacity: number,
  parameters: THREE.MeshLambertMaterialParameters,
): [solid: THREE.MeshLambertMaterial, ghost: THREE.MeshLambertMaterial] {
  const make = (ghost: boolean) => {
    const material = new THREE.MeshLambertMaterial({
      ...parameters,
      transparent: ghost,
      depthWrite: !ghost,
      forceSinglePass: true,
    })
    material.onBeforeCompile = (shader) => {
      shader.uniforms.trackMask = { value: mask.texture }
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
          varying float vAway;
          float clearness(vec2 at) {${CLEARNESS[area]}
          }`,
        )
        .replace(
          '#include <map_fragment>',
          `float clear = clearness(gl_FragCoord.xy / screenSize);
          ${ghost ? `if (clear < 0.01) discard;\ndiffuseColor.a = mix(1.0, ${opacity.toFixed(3)}, clear);` : 'if (clear >= 0.01) discard;'}
          #include <map_fragment>`,
        )
    }
    material.customProgramCacheKey = () => `fading-${area}-${ghost ? opacity : 'solid'}`
    return material
  }
  return [make(false), make(true)]
}
