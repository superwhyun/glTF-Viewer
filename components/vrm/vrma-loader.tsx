import { useCallback } from "react"
import { VRM, VRMAnimationLoaderPlugin } from "@pixiv/three-vrm"
import * as THREE from "three"

export function useVRMALoader() {
  const loadVRMA = useCallback(async (
    file: File, 
    vrm: VRM,
    onLoad?: (clips: THREE.AnimationClip[]) => void,
    onError?: (error: Error) => void
  ) => {
    try {
      console.log('🎭 Loading VRMA file:', file.name)
      
      const loader = new THREE.GLTFLoader()
      loader.register((parser) => new VRMAnimationLoaderPlugin(parser))
      
      const url = URL.createObjectURL(file)
      
      loader.load(
        url,
        (gltf) => {
          URL.revokeObjectURL(url)
          
          // Extract VRM animations
          const vrmAnimations = gltf.userData.vrmAnimations
          
          if (vrmAnimations && vrmAnimations.length > 0) {
            console.log(`✅ Loaded ${vrmAnimations.length} VRMA animations`)
            
            // Create Three.js animation clips from VRM animations
            const animationClips: THREE.AnimationClip[] = []
            
            vrmAnimations.forEach((vrmAnimation: any, index: number) => {
              try {
                // Create animation clip from VRM animation
                const clip = vrmAnimation.createAnimationClip(vrm)
                if (clip) {
                  clip.name = vrmAnimation.name || `VRMA Animation ${index + 1}`
                  animationClips.push(clip)
                  console.log(`📽️ Created clip: ${clip.name}, duration: ${clip.duration}s`)
                }
              } catch (error) {
                console.warn(`⚠️ Failed to create clip ${index}:`, error)
              }
            })
            
            if (animationClips.length > 0 && onLoad) {
              onLoad(animationClips)
            } else {
              throw new Error('No valid animation clips could be created')
            }
          } else {
            throw new Error('No VRM animations found in VRMA file')
          }
        },
        (progress) => {
          console.log('📊 VRMA load progress:', (progress.loaded / progress.total * 100) + '%')
        },
        (error) => {
          URL.revokeObjectURL(url)
          console.error('❌ Error loading VRMA:', error)
          if (onError) onError(error as Error)
        }
      )
    } catch (error) {
      console.error('❌ Failed to load VRMA file:', error)
      if (onError) onError(error as Error)
    }
  }, [])

  return { loadVRMA }
}

// %%%%%LAST%%%%%