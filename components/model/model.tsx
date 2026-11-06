import { useEffect, useRef, useMemo, useState } from "react"
import { useGLTF } from "@react-three/drei"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import * as ThreeVRM from "@pixiv/three-vrm"
import { ModelAligner } from "../rendering/model-aligner"

interface ModelProps {
  url: string
  fileName?: string // Add fileName prop
  onLoad: () => void
  wireframe?: boolean
  onAnimationInit?: (gltf: any, mixer: THREE.AnimationMixer) => void
  onAnimationUpdate?: () => void
  onSceneReady?: (scene: any, gltf: any) => void
  isAnimationPlaying?: boolean
  autoAlign?: boolean
  externalMixer?: THREE.AnimationMixer | null
  onVRMLoad?: (vrm: ThreeVRM.VRM) => void // Add VRM callback
}

export function Model({ url, fileName, onLoad, wireframe = false, onAnimationInit, onAnimationUpdate, onSceneReady, isAnimationPlaying = false, autoAlign = true, externalMixer, onVRMLoad }: ModelProps) {
  const [isVRMFile, setIsVRMFile] = useState(false)
  
  // Check if file is VRM - use fileName if available, fallback to URL
  useEffect(() => {
    const fileToCheck = fileName || url
    const isVRM = fileToCheck.includes('.vrm') || fileToCheck.toLowerCase().includes('.vrm')
    console.log('🔍 VRM detection:', {
      fileName,
      url,
      fileToCheck,
      containsVRM: fileToCheck.includes('.vrm'),
      containsVRMLower: fileToCheck.toLowerCase().includes('.vrm'),
      isVRM
    })
    setIsVRMFile(isVRM)
  }, [url, fileName])
  
  // Load with VRM plugin if VRM file
  const gltf = useGLTF(url, true, true, isVRMFile ? (loader) => {
    loader.register((parser) => new ThreeVRM.VRMLoaderPlugin(parser))
  } : undefined)
  
  const { scene, animations } = gltf
  const mixerRef = useRef<THREE.AnimationMixer>()
  const vrmRef = useRef<ThreeVRM.VRM>()
  const alignmentRootRef = useRef<THREE.Group>(null)
  
  // Check if this model has animations
  const hasAnimations = animations && animations.length > 0
  
  const optimizedScene = useMemo(() => {
    if (!scene) return null
    
    // If model has animations, use original scene to preserve animation bindings
    if (hasAnimations) {
      // Apply optimizations directly to the original scene
      scene.traverse((child: any) => {
        if (child.isMesh) {
          // Enable frustum culling
          child.frustumCulled = true
          
          // Optimize geometry
          if (child.geometry) {
            child.geometry.computeBoundingBox()
            child.geometry.computeBoundingSphere()
          }
          
          // Optimize materials
          if (child.material) {
            const materials = Array.isArray(child.material) ? child.material : [child.material]
            materials.forEach((material: any) => {
              // Enable material caching
              material.needsUpdate = false
              
              // Optimize shadow settings  
              material.shadowSide = THREE.FrontSide
              
              // Safely optimize textures
              const optimizeTexture = (texture: any) => {
                if (!texture) return
                
                try {
                  // For sRGB textures, ensure proper format
                  if (texture.encoding === THREE.sRGBEncoding) {
                    texture.format = THREE.RGBAFormat
                    texture.type = THREE.UnsignedByteType
                    // Disable mipmaps for sRGB textures to prevent GL errors
                    texture.generateMipmaps = false
                    texture.minFilter = THREE.LinearFilter
                    texture.magFilter = THREE.LinearFilter
                  } else {
                    // For non-sRGB textures, check format compatibility
                    if (texture.format === THREE.RGBFormat) {
                      // RGB format often causes issues with mipmaps
                      texture.generateMipmaps = false
                      texture.minFilter = THREE.LinearFilter
                    } else {
                      // Safe to use mipmaps for RGBA format
                      texture.generateMipmaps = true
                      texture.minFilter = THREE.LinearMipmapLinearFilter
                    }
                    texture.magFilter = THREE.LinearFilter
                  }
                  
                  // Set wrapping
                  texture.wrapS = THREE.ClampToEdgeWrapping
                  texture.wrapT = THREE.ClampToEdgeWrapping
                } catch (error) {
                  // Silently handle texture optimization errors
                  console.warn('Texture optimization failed:', error)
                }
              }
              
              // Apply to all texture types
              ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'].forEach(key => {
                optimizeTexture(material[key])
              })
            })
          }
        }
      })
      
      return scene
    } else {
      // For non-animated models, use cloned scene for safety
      const clonedScene = scene.clone()
      
      // Apply performance optimizations to cloned scene
      clonedScene.traverse((child: any) => {
        if (child.isMesh) {
          // Enable frustum culling
          child.frustumCulled = true
          
          // Optimize geometry
          if (child.geometry) {
            child.geometry.computeBoundingBox()
            child.geometry.computeBoundingSphere()
          }
          
          // Optimize materials
          if (child.material) {
            const materials = Array.isArray(child.material) ? child.material : [child.material]
            materials.forEach((material: any) => {
              // Enable material caching
              material.needsUpdate = false
              
              // Optimize shadow settings
              material.shadowSide = THREE.FrontSide
              
              // Safely optimize textures
              const optimizeTexture = (texture: any) => {
                if (!texture) return
                
                try {
                  // For sRGB textures, ensure proper format
                  if (texture.encoding === THREE.sRGBEncoding) {
                    texture.format = THREE.RGBAFormat
                    texture.type = THREE.UnsignedByteType
                    // Disable mipmaps for sRGB textures to prevent GL errors
                    texture.generateMipmaps = false
                    texture.minFilter = THREE.LinearFilter
                    texture.magFilter = THREE.LinearFilter
                  } else {
                    // For non-sRGB textures, check format compatibility
                    if (texture.format === THREE.RGBFormat) {
                      // RGB format often causes issues with mipmaps
                      texture.generateMipmaps = false
                      texture.minFilter = THREE.LinearFilter
                    } else {
                      // Safe to use mipmaps for RGBA format
                      texture.generateMipmaps = true
                      texture.minFilter = THREE.LinearMipmapLinearFilter
                    }
                    texture.magFilter = THREE.LinearFilter
                  }
                  
                  // Set wrapping
                  texture.wrapS = THREE.ClampToEdgeWrapping
                  texture.wrapT = THREE.ClampToEdgeWrapping
                } catch (error) {
                  // Silently handle texture optimization errors
                  console.warn('Texture optimization failed:', error)
                }
              }
              
              // Apply to all texture types
              ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'].forEach(key => {
                optimizeTexture(material[key])
              })
            })
          }
        }
      })
      
      return clonedScene
    }
  }, [scene, hasAnimations])

  // Store gltf and callbacks references to prevent reinitialization
  const gltfRef = useRef(gltf)
  gltfRef.current = gltf
  
  const callbacksRef = useRef({ onLoad, onAnimationInit, onSceneReady })
  callbacksRef.current = { onLoad, onAnimationInit, onSceneReady }

  useEffect(() => {
    console.log('🔄 Model useEffect triggered - optimizedScene:', !!optimizedScene, 'scene:', !!scene, 'animations:', animations?.length, 'isVRM:', isVRMFile)
    console.log('🔍 Scene details:', {
      scene: !!scene,
      optimizedScene: !!optimizedScene,
      sceneUserData: scene?.userData,
      hasVRM: !!(scene?.userData?.vrm),
      animationsPresent: !!(animations && animations.length > 0),
      isVRMFileState: isVRMFile,
      urlContainsVRM: url.includes('.vrm')
    })
    
    if (optimizedScene && scene) {
      // Check for VRM data - this is a better indicator than file extension
      const hasVRMData = !!(scene.userData && scene.userData.vrm)
      const actuallyIsVRM = isVRMFile || hasVRMData
      
      console.log('🔍 VRM detection results:', {
        isVRMFile,
        hasVRMData,
        actuallyIsVRM,
        shouldInitMixer: (animations && animations.length > 0) || actuallyIsVRM
      })
      
      // Check for VRM data if this is a VRM file or has VRM data
      if (actuallyIsVRM && scene.userData.vrm) {
        const vrm = scene.userData.vrm as ThreeVRM.VRM
        vrmRef.current = vrm
        console.log('🤖 VRM found:', vrm)
        if (onVRMLoad) onVRMLoad(vrm)
      }
      
      callbacksRef.current.onLoad()
      
      // Initialize animation mixer for models with animations OR VRM models (detected by data or extension)
      // VRM models should ALWAYS initialize mixer even without animations for external animation support
      if ((animations && animations.length > 0) || actuallyIsVRM) {
        if (!mixerRef.current) {
          console.log('🎭 Setting up animation mixer (animations:', animations?.length || 0, ', actuallyIsVRM:', actuallyIsVRM, ')')
          console.log('🔍 Using scene for mixer:', {
            optimizedScene: !!optimizedScene,
            originalScene: !!scene,
            sceneType: optimizedScene === scene ? 'original' : 'cloned',
            sceneUserData: optimizedScene?.userData,
            optimizedSceneChildrenCount: optimizedScene?.children?.length
          })
          
          // Use the scene that will be rendered (original for animations, cloned for static models)
          const mixer = new THREE.AnimationMixer(optimizedScene)
          mixerRef.current = mixer
          
          // ALWAYS call onAnimationInit for VRM models, even without animations
          if (callbacksRef.current.onAnimationInit) {
            console.log('📞 Calling onAnimationInit with:')
            console.log('  - gltf.scene:', !!gltfRef.current.scene)
            console.log('  - gltf.scene.userData:', Object.keys(gltfRef.current.scene?.userData || {}))
            console.log('  - gltf.animations:', gltfRef.current.animations?.length || 0)
            console.log('  - mixer:', !!mixer)
            console.log('  - mixer.getRoot():', !!mixer.getRoot())
            console.log('  - optimizedScene:', !!optimizedScene)
            console.log('  - actuallyIsVRM:', actuallyIsVRM)
            
            // Ensure we pass the gltf object with the correct scene reference
            const gltfForInit = {
              ...gltfRef.current,
              scene: gltfRef.current.scene || optimizedScene // Fallback to optimizedScene
            }
            
            callbacksRef.current.onAnimationInit(gltfForInit, mixer)
          } else {
            console.log('⚠️ onAnimationInit callback not provided')
          }
        } else {
          console.log('🔄 Animation mixer already initialized, skipping...')
        }
      } else {
        console.log('❌ No animations found and not a VRM model - no mixer initialization')
      }

      // Pass scene data for scene graph (only once)
      if (callbacksRef.current.onSceneReady) {
        callbacksRef.current.onSceneReady(optimizedScene, { animations, scene: optimizedScene, vrm: vrmRef.current })
      }
    } else {
      console.log('⚠️ Missing required data:', {
        optimizedScene: !!optimizedScene,
        scene: !!scene
      })
    }
  }, [optimizedScene, scene, animations, isVRMFile, onVRMLoad, url])

  useEffect(() => {
    if (!optimizedScene) return
    optimizedScene.traverse((child: any) => {
      if (child.isMesh && child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach((material: any) => {
            if (material.wireframe !== wireframe) {
              material.wireframe = wireframe
              material.needsUpdate = true
            }
          })
        } else {
          if (child.material.wireframe !== wireframe) {
            child.material.wireframe = wireframe
            child.material.needsUpdate = true
          }
        }
      }
    })
  }, [optimizedScene, wireframe])

  // Update animation mixer and VRM
  useFrame((state, delta) => {
    // Use external mixer if available, otherwise use internal mixer
    const activeMixer = externalMixer || mixerRef.current
    
    if (activeMixer) {
      // Log occasionally to check if mixer is updating
      // if (Math.floor(state.clock.elapsedTime * 10) % 100 === 0) {
      //   console.log('🔄 Model useFrame: activeMixer updating', {
      //     isExternal: !!externalMixer,
      //     mixerTime: activeMixer.time?.toFixed(3),
      //     delta: delta.toFixed(3),
      //     hasVRM: !!vrmRef.current
      //   })
      // }
      
      // Always update the mixer to keep animations running
      activeMixer.update(delta)
      
      // Update VRM if present
      if (vrmRef.current) {
        vrmRef.current.update(delta)
      }
      
      // Call the update callback if provided
      if (onAnimationUpdate) {
        onAnimationUpdate()
      }
    }
  })

  // Cleanup on URL change (new model loaded)
  useEffect(() => {
    return () => {
      console.log('🧹 Model cleanup triggered - clearing animation mixer')
      if (mixerRef.current) {
        mixerRef.current.stopAllAction()
        mixerRef.current = undefined
      }
    }
  }, [url]) // Trigger cleanup when URL changes

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      console.log('🧹 Model unmount cleanup')
      if (mixerRef.current) {
        mixerRef.current.stopAllAction()
        mixerRef.current = undefined
      }
    }
  }, [])

  if (!optimizedScene) return null
  
  return (
    <>
      <group ref={alignmentRootRef}>
        <primitive object={optimizedScene} />
      </group>
      {autoAlign && <ModelAligner scene={optimizedScene} containerRef={alignmentRootRef} />}
    </>
  )
}

// %%%%%LAST%%%%%
