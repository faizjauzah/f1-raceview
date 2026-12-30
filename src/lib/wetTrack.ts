import * as THREE from 'three'
import type { Rgb } from '@/lib/sunlight'

/** How wet the roads look. One is shared, so that every road changes at once. */
export type WetTrack = ReturnType<typeof makeWetTrack>

export function makeWetTrack() {
  const uniforms = { wet: { value: 0 }, wetSky: { value: new THREE.Color() } }
  return {
    uniforms,
    /** Sets how wet the roads are, from 0 to 1, and the colour of the sky they mirror. */
    set(wet: number, sky: Rgb) {
      uniforms.wet.value = wet
      uniforms.wetSky.value.setRGB(...sky, THREE.SRGBColorSpace)
    },
  }
}

/** Makes a material get darker when it is wet, and mirror the sky where it is seen at a low angle. */
export function wettable<Material extends THREE.Material>(material: Material, wetTrack: WetTrack) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wetTrack.uniforms)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float wet;\nuniform vec3 wetSky;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - 0.5 * wet;')
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.35, wet);',
      )
      .replace(
        '#include <opaque_fragment>',
        `float grazing = 1.0 - abs(dot(normal, normalize(vViewPosition)));
        outgoingLight = mix(outgoingLight, wetSky, wet * (0.05 + 0.6 * pow(grazing, 3.0)));
        #include <opaque_fragment>`,
      )
  }
  material.customProgramCacheKey = () => 'wettable'
  return material
}
