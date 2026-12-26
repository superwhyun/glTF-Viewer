import { useState, useCallback, useRef } from "react"
import * as THREE from "three"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js"
import * as ThreeVRM from "@pixiv/three-vrm"

interface Animation {
  name: string
  duration: number
  action?: any
}

export function useAnimation() {
  const [animations, setAnimations] = useState<Animation[]>([])
  const [currentAnimation, setCurrentAnimation] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [playbackSpeed, setPlaybackSpeed] = useState(1)
  const mixerRef = useRef<any>(null)
  const actionsRef = useRef<{ [key: string]: any }>({})
  const lastUpdateTimeRef = useRef<number>(0)
  const currentModelRef = useRef<any>(null) // Store current model reference
  const currentVRMRef = useRef<ThreeVRM.VRM | null>(null) // Store current VRM reference

  // Clear model reference on reset
  const resetAnimationState = useCallback(() => {
    console.log('🔄 Resetting animation state...')
    
    // Stop and clear all current actions
    if (mixerRef.current) {
      mixerRef.current.stopAllAction()
      mixerRef.current = null
    }
    
    // Clear all actions
    Object.values(actionsRef.current).forEach((action: any) => {
      if (action) {
        action.stop()
        action.enabled = false
      }
    })
    actionsRef.current = {}
    
    // Keep model/VRM reference for animation loading - only clear when explicitly needed
    console.log('🔍 Keeping model/VRM reference for animation loading:', {
      model: currentModelRef.current,
      vrm: currentVRMRef.current
    })
    
    // Reset all state
    setAnimations([])
    setCurrentAnimation(null)
    setIsPlaying(false)
    setCurrentTime(0)
    setPlaybackSpeed(1)
    lastUpdateTimeRef.current = 0
    
    console.log('✅ Animation state reset complete')
  }, [])

  // Completely clear all references including model - used when model is closed
  const clearAllReferences = useCallback(() => {
    console.log('🔄 Completely clearing all animation references...')
    
    // First do normal reset
    resetAnimationState()
    
    // Then clear model and VRM references
    currentModelRef.current = null
    currentVRMRef.current = null
    
    console.log('✅ All references cleared')
  }, [resetAnimationState])

  const initializeAnimations = useCallback((gltf: any, mixer: any) => {
    console.log('=== Animation Initialization ===')
    console.log('🔍 GLTF object:', gltf)
    console.log('🔍 GLTF scene:', gltf.scene)
    console.log('🔍 GLTF scenes:', gltf.scenes)
    console.log('🔍 GLTF animations:', gltf.animations)
    console.log('🔍 GLTF VRM:', gltf.scene?.userData?.vrm)
    console.log('🔍 Mixer root object:', mixer?.getRoot())
    
    // Store model reference for later animation loading - try multiple approaches
    let sceneRef = null
    
    // Method 1: Direct scene reference from gltf
    if (gltf.scene) {
      sceneRef = gltf.scene
      console.log('✅ Got scene from gltf.scene')
    }
    // Method 2: First scene from scenes array
    else if (gltf.scenes && gltf.scenes.length > 0) {
      sceneRef = gltf.scenes[0]
      console.log('✅ Got scene from gltf.scenes[0]')
    }
    // Method 3: Scene from mixer root (fallback)
    else if (mixer && mixer.getRoot()) {
      sceneRef = mixer.getRoot()
      console.log('✅ Got scene from mixer.getRoot()')
    }
    
    if (!sceneRef) {
      console.error('❌ Could not find scene reference from any source!')
      console.error('🔍 Available data:', {
        'gltf.scene': !!gltf.scene,
        'gltf.scenes': gltf.scenes?.length || 0,
        'mixer.getRoot()': !!mixer?.getRoot()
      })
    } else {
      currentModelRef.current = sceneRef
      console.log('✅ Stored model reference:', currentModelRef.current)
      console.log('🔍 Scene details:', {
        isObject3D: sceneRef?.isObject3D,
        type: sceneRef?.type,
        children: sceneRef?.children?.length || 0,
        userData: Object.keys(sceneRef?.userData || {})
      })
    }
    
    // Store VRM reference if available
    if (sceneRef?.userData?.vrm) {
      currentVRMRef.current = sceneRef.userData.vrm
      console.log('🤖 Stored VRM reference:', currentVRMRef.current)
    } else if (gltf.scene?.userData?.vrm) {
      currentVRMRef.current = gltf.scene.userData.vrm
      console.log('🤖 Stored VRM reference from gltf.scene:', currentVRMRef.current)
    }
    
    console.log('🔍 Mixer provided:', !!mixer)
    
    // Check if we have any pre-loaded animations waiting to be applied
    const preLoadedAnimations = animations.filter(anim => anim.action === null)
    console.log('🔍 Found pre-loaded animations:', preLoadedAnimations.length)
    
    // Stop and clear previous actions without clearing model references
    if (mixerRef.current) {
      mixerRef.current.stopAllAction()
      mixerRef.current = null
    }
    
    // Clear all actions
    Object.values(actionsRef.current).forEach((action: any) => {
      if (action) {
        action.stop()
        action.enabled = false
      }
    })
    actionsRef.current = {}
    
    // Reset playing state but keep model references
    setIsPlaying(false)
    setCurrentTime(0)
    lastUpdateTimeRef.current = 0
    
    // Set the mixer reference - ALWAYS set this even if no animations
    mixerRef.current = mixer
    console.log('🔧 Mixer reference set:', !!mixerRef.current)
    
    // Start with existing pre-loaded animations
    const animationList: Animation[] = [...preLoadedAnimations]

    // Add animations from the model itself
    if (gltf.animations && gltf.animations.length > 0) {
      gltf.animations.forEach((clip: any, index: number) => {
        console.log(`Model Animation ${index}: ${clip.name}, Duration: ${clip.duration}s`)
        
        const action = mixer.clipAction(clip)
        const name = clip.name || `Model Animation ${index + 1}`
        
        // Set up action properly
        action.setLoop(THREE.LoopRepeat, Infinity)
        action.clampWhenFinished = false
        action.enabled = false
        action.reset()
        
        actionsRef.current[name] = action
        animationList.push({
          name,
          duration: clip.duration,
          action
        })
      })
    } else {
      console.log('ℹ️ No animations found in model - model ready for external animations')
    }

    // Now create actions for pre-loaded animations if they don't have them yet
    preLoadedAnimations.forEach((preAnim, index) => {
      if (!preAnim.action) {
        console.log(`Creating action for pre-loaded animation: ${preAnim.name}`)
        // We need the original clip to create an action
        // For now, we'll just keep them as pending - the user will need to reload
        console.warn(`⚠️ Pre-loaded animation "${preAnim.name}" cannot be activated without the original file. Please reload the animation file.`)
      }
    })

    console.log(`✅ Initialized ${animationList.length} total animations (${preLoadedAnimations.length} pre-loaded + ${gltf.animations?.length || 0} from model)`)
    console.log('🔍 Current state after initialization:')
    console.log('  - mixerRef.current:', !!mixerRef.current)
    console.log('  - currentModelRef.current:', !!currentModelRef.current)
    console.log('  - currentVRMRef.current:', !!currentVRMRef.current)
    console.log('  - animationList.length:', animationList.length)
    console.log('  - actionsRef keys:', Object.keys(actionsRef.current))
    
    // If no animations at all, create a mock/placeholder animation for UI consistency
    if (animationList.length === 0) {
      console.log('📋 No animations found - creating placeholder animation for UI consistency')
      const mockAnimation = {
        name: "No animations available",
        duration: 0,
        action: null // No actual action, just for UI
      }
      animationList.push(mockAnimation)
      setCurrentAnimation(mockAnimation.name)
    }
    
    setAnimations(animationList)
    
    // Auto-select and play first animation if available
    const playableAnimations = animationList.filter(anim => anim.action !== null)
    if (playableAnimations.length > 0) {
      const firstAnimation = playableAnimations[0].name
      setCurrentAnimation(firstAnimation)
      
      // Auto-play the first animation using a direct approach
      console.log('🎬 Auto-playing first animation:', firstAnimation)
      setTimeout(() => {
        // Call playAnimation directly here to avoid dependency issues
        if (!mixerRef.current) {
          console.error('❌ No mixer available for auto-play')
          return
        }
        
        const action = actionsRef.current[firstAnimation]
        if (!action) {
          console.error('❌ Animation not found for auto-play:', firstAnimation)
          return
        }

        // Configure and play the animation
        action.stop()
        action.reset()
        action.setLoop(THREE.LoopRepeat, Infinity)
        action.setEffectiveTimeScale(1)
        action.setEffectiveWeight(1.0)
        action.time = 0
        action.enabled = true
        action.paused = false
        mixerRef.current.setTime(0)
        action.play()
        
        // Update state
        setIsPlaying(true)
        setCurrentTime(0)
        
        console.log('✅ Auto-play started for:', firstAnimation)
      }, 100) // Small delay to ensure state is updated
    } else if (animationList.length > 0) {
      // If we have animations but none are playable (all pre-loaded), select the first one
      setCurrentAnimation(animationList[0].name)
      console.log('📋 Selected first animation (not playable):', animationList[0].name)
    } else {
      // No animations at all, but model and mixer are ready for external animations
      console.log('📋 No animations present but model ready for external animations')
      setCurrentAnimation(null)
    }
    
    console.log('✅ Animation initialization complete')
  }, [animations]) // Include animations in dependencies to handle pre-loaded animations

  const playAnimation = useCallback((animationName?: string) => {
    console.log('🎬 Play animation called:', animationName || currentAnimation)
    console.log('🔍 Current isPlaying state BEFORE:', isPlaying)
    console.log('🔍 Current mixer available:', !!mixerRef.current)
    console.log('🔍 Current model reference:', !!currentModelRef.current)
    console.log('🔍 Available actions in actionsRef:', Object.keys(actionsRef.current))
    console.log('🔍 Current animations list:', animations.map(anim => ({ name: anim.name, hasAction: !!anim.action })))
    
    // If no mixer but we have a model, create one
    if (!mixerRef.current && currentModelRef.current) {
      console.log('🔧 Creating mixer for existing model...')
      mixerRef.current = new THREE.AnimationMixer(currentModelRef.current)
    }
    
    if (!mixerRef.current) {
      console.error('❌ No mixer available and no model to create one from')
      console.error('🔍 Debug info:')
      console.error('  - mixerRef.current:', mixerRef.current)
      console.error('  - currentModelRef.current:', currentModelRef.current)
      console.error('  - currentAnimation:', currentAnimation)
      console.error('  - animationName:', animationName)
      console.error('  - Available actions:', Object.keys(actionsRef.current))
      return
    }
    
    const targetAnimation = animationName || currentAnimation
    
    // Handle special case where no animations are available
    if (targetAnimation === "No animations available" || !targetAnimation) {
      console.log('⚠️ No actual animations to play. Ready for external animation loading.')
      // Don't show error, just indicate that animations can be loaded
      return
    }
    
    const action = actionsRef.current[targetAnimation]
    // action이 없거나 이름에 incompatible이 포함된 경우, 안내 메시지 출력 후 함수 종료
    if (!action || targetAnimation.includes("incompatible")) {
      console.warn(
        `Cannot play animation: "${targetAnimation}" - This animation is marked as incompatible or does not have a valid action.`
      );
      return;
    }

    console.log('🔍 Before action setup:', {
      isRunning: action.isRunning(),
      enabled: action.enabled,
      paused: action.paused,
      time: action.time,
      weight: action.getEffectiveWeight(),
      timeScale: action.getEffectiveTimeScale()
    })

    // Stop and disable all other animations
    Object.entries(actionsRef.current).forEach(([name, otherAction]: [string, any]) => {
      if (name !== targetAnimation && otherAction) {
        otherAction.stop()
        otherAction.enabled = false
        otherAction.reset()
      }
    })

    // Configure action in proper order
    console.log('🔧 Configuring action in proper order...')
    
    // For VRMA animations, suppress PropertyBinding errors temporarily
    const isVRMAAnimation = targetAnimation.includes('VRMA')
    if (isVRMAAnimation) {
      console.log('🎭 Setting up VRMA animation, PropertyBinding warnings are expected and can be ignored')
    }
    
    // First, stop and reset
    action.stop()
    action.reset()
    
    // Set loop mode first (before enabling)
    action.setLoop(THREE.LoopRepeat, Infinity)
    
    // Set time scale and weight
    action.setEffectiveTimeScale(playbackSpeed)
    action.setEffectiveWeight(1.0)
    
    // Set time to 0
    action.time = 0
    
    // Enable and unpause
    action.enabled = true
    action.paused = false
    
    // Reset mixer time
    mixerRef.current.setTime(0)
    
    // Finally, play
    action.play()
    
    console.log('✅ After action setup:', {
      isRunning: action.isRunning(),
      enabled: action.enabled,
      paused: action.paused,
      time: action.time,
      weight: action.getEffectiveWeight(),
      timeScale: action.getEffectiveTimeScale(),
      duration: action.getClip().duration
    })
    
    // Set the React state
    console.log('📝 Setting isPlaying to true...')
    setIsPlaying(true)
    setCurrentAnimation(targetAnimation)
    setCurrentTime(0)
    
    // Verify mixer state
    console.log('🔄 Mixer state:', {
      time: mixerRef.current.time,
      timeScale: mixerRef.current.timeScale
    })
  }, [currentAnimation, playbackSpeed, isPlaying, animations])

  const pauseAnimation = useCallback(() => {
    if (currentAnimation && actionsRef.current[currentAnimation]) {
      const action = actionsRef.current[currentAnimation]
      action.paused = true
      setIsPlaying(false)
    }
  }, [currentAnimation])

  const resumeAnimation = useCallback(() => {
    if (currentAnimation && actionsRef.current[currentAnimation]) {
      const action = actionsRef.current[currentAnimation]
      action.paused = false
      setIsPlaying(true)
    }
  }, [currentAnimation])

  const stopAnimation = useCallback(() => {
    if (currentAnimation && actionsRef.current[currentAnimation]) {
      const action = actionsRef.current[currentAnimation]
      action.stop()
      action.reset()
      setIsPlaying(false)
      setCurrentTime(0)
      lastUpdateTimeRef.current = 0
    }
  }, [currentAnimation])

  const setAnimationTime = useCallback((time: number) => {
    if (currentAnimation && actionsRef.current[currentAnimation]) {
      const action = actionsRef.current[currentAnimation]
      
      // Don't allow setting time to reset playing state unexpectedly
      const wasPlaying = action.isRunning()
      action.time = Math.max(0, Math.min(time, action.getClip().duration))
      
      // If animation was playing, make sure it continues playing
      if (wasPlaying && !action.isRunning()) {
        action.play()
      }
      
      setCurrentTime(action.time)
    }
  }, [currentAnimation])

  const changePlaybackSpeed = useCallback((speed: number) => {
    setPlaybackSpeed(speed)
    if (currentAnimation && actionsRef.current[currentAnimation]) {
      actionsRef.current[currentAnimation].setEffectiveTimeScale(speed)
    }
  }, [currentAnimation])

  const updateTime = useCallback(() => {
    if (!mixerRef.current || !currentAnimation || !actionsRef.current[currentAnimation]) {
      return
    }

    const now = Date.now()
    if (now - lastUpdateTimeRef.current < 16) return // ~60 FPS

    const action = actionsRef.current[currentAnimation]
    if (action && action.isRunning()) {
      const newTime = action.time
      const duration = action.getClip().duration
      
      setCurrentTime(newTime)
      lastUpdateTimeRef.current = now
      
      // Check if animation has finished
      if (newTime >= duration && !action.loop) {
        setIsPlaying(false)
      }
    }
  }, [currentAnimation])

  // Load external animation from URL (works for both blob: URLs and Tauri model:// URLs)
  const loadAnimationFromUrl = useCallback(async (url: string, fileName: string, shouldRevokeUrl = false) => {
    console.log('=== 🔄 loadAnimationFromUrl called ===')
    console.log('📁 File:', fileName)
    console.log('🔍 Current model reference:', currentModelRef.current)
    console.log('🔍 Model reference details:')
    console.log('  - isObject3D:', currentModelRef.current?.isObject3D)
    console.log('  - type:', currentModelRef.current?.type)
    console.log('  - children count:', currentModelRef.current?.children?.length)
    console.log('  - userData keys:', Object.keys(currentModelRef.current?.userData || {}))
    console.log('  - has VRM:', !!currentModelRef.current?.userData?.vrm)
    console.log('🔍 Current VRM reference:', currentVRMRef.current)
    console.log('🔍 Current mixer reference:', mixerRef.current)
    console.log('🔍 Current animations:', animations.length)
    
    // Allow loading animation file even without a model for preview purposes
    if (!currentModelRef.current) {
      console.warn('⚠️ No model currently loaded. Animation will be loaded but cannot be played until a model is loaded.')
      console.warn('🔍 This might happen if:')
      console.warn('  - Model is still loading')
      console.warn('  - initializeAnimations was not called')
      console.warn('  - VRM model loading failed to set modelRef')
      // Instead of returning early, we'll load the animation file and store it
      // The animations will be applied when a model is loaded later
    }

    try {
      console.log('🔄 Loading animation file:', fileName)
      
      const loader = new GLTFLoader()
      const dracoLoader = new DRACOLoader()
      dracoLoader.setDecoderPath('/draco/')
      loader.setDRACOLoader(dracoLoader)
      
      // Check if this is a VRMA file and we have a VRM model
      const isVRMA = fileName.toLowerCase().endsWith('.vrma')
      const hasVRM = currentVRMRef.current !== null
      
      if (isVRMA) {
        console.log('🎭 Loading VRMA file:', { hasVRM, vrmRef: !!currentVRMRef.current })
        // Try different ways to register the VRM animation loader
        try {
          // Method 1: Try direct constructor
          if (ThreeVRM.VRMAnimationLoaderPlugin) {
            loader.register((parser) => new ThreeVRM.VRMAnimationLoaderPlugin(parser))
            console.log('✅ Registered VRMAnimationLoaderPlugin directly')
          }
          // Method 2: Try as a default export
          else if ((ThreeVRM as any).default && (ThreeVRM as any).default.VRMAnimationLoaderPlugin) {
            loader.register((parser) => new (ThreeVRM as any).default.VRMAnimationLoaderPlugin(parser))
            console.log('✅ Registered VRMAnimationLoaderPlugin from default')
          }
          // Method 3: Try accessing from the namespace
          else {
            console.warn('⚠️ VRMAnimationLoaderPlugin not found in expected locations')
            console.log('Available exports:', Object.keys(ThreeVRM))
          }
        } catch (error) {
          console.error('❌ Failed to register VRMAnimationLoaderPlugin:', error)
        }
      }
      
      const cleanup = () => {
        dracoLoader.dispose()
        if (shouldRevokeUrl) {
          URL.revokeObjectURL(url)
        }
      }
      
      return new Promise<void>((resolve, reject) => {
        loader.load(
          url,
          (gltf) => {
            cleanup()
            
            let newAnimationClips: THREE.AnimationClip[] = []
            
            if (isVRMA && hasVRM && gltf.userData.vrmAnimations) {
              // Handle VRMA files - create proper clips for VRM model
              console.log('🎭 Processing VRMA animations for VRM model')
              console.log('🔍 VRM humanoid bones:', currentVRMRef.current?.humanoid?.humanBones ? Object.keys(currentVRMRef.current.humanoid.humanBones) : 'none')
              const vrmAnimations = gltf.userData.vrmAnimations
              
              vrmAnimations.forEach((vrmAnimation: any, index: number) => {
                try {
                  // Use the VRM's createAnimationClip method to properly map nodes
                  console.log(`🔄 Processing VRMA animation ${index}:`, vrmAnimation.name || `Animation ${index}`)
                  const clip = vrmAnimation.createAnimationClip(currentVRMRef.current!)
                  if (clip) {
                    clip.name = vrmAnimation.name || `VRMA Animation ${index + 1}`
                    newAnimationClips.push(clip)
                    console.log(`📽️ Created properly mapped VRMA clip: ${clip.name}, duration: ${clip.duration}s, tracks: ${clip.tracks.length}`)
                  } else {
                    console.warn(`⚠️ Failed to create clip for VRMA animation ${index} - createAnimationClip returned null`)
                  }
                } catch (error) {
                  console.warn(`⚠️ Failed to create VRMA clip ${index}:`, error)
                  
                  // Fallback: try to use the raw clip if available
                  if (vrmAnimation.clip) {
                    console.log(`🔄 Attempting fallback with raw clip for animation ${index}`)
                    const fallbackClip = vrmAnimation.clip.clone()
                    fallbackClip.name = `${vrmAnimation.name || `VRMA Animation ${index + 1}`} (raw)`
                    newAnimationClips.push(fallbackClip)
                    console.log(`📽️ Added fallback VRMA clip: ${fallbackClip.name}`)
                  }
                }
              })
            } else if (isVRMA && !hasVRM) {
              // VRMA file but no VRM model - try to use raw animations with warning
              console.warn('⚠️ VRMA file detected but no VRM model loaded. Attempting to use raw animations.')
              if (gltf.userData.vrmAnimations) {
                const vrmAnimations = gltf.userData.vrmAnimations
                vrmAnimations.forEach((vrmAnimation: any, index: number) => {
                  // Try to get raw animation without VRM mapping
                  if (vrmAnimation.clip) {
                    const clip = vrmAnimation.clip.clone()
                    clip.name = vrmAnimation.name || `Raw VRMA Animation ${index + 1}`
                    newAnimationClips.push(clip)
                    console.log(`📽️ Added raw VRMA clip: ${clip.name} (may have node mapping issues)`)
                  }
                })
              }
              if (gltf.animations && gltf.animations.length > 0) {
                console.log('🎭 Also adding regular GLTF animations from VRMA file')
                newAnimationClips.push(...gltf.animations)
              }
            } else if (gltf.animations && gltf.animations.length > 0) {
              // Handle regular GLB/GLTF animations
              console.log('🎭 Processing regular GLTF animations')
              newAnimationClips = gltf.animations
            } else {
              console.warn('⚠️ No animations found in file')
              reject(new Error('No animations found in the file'))
              return
            }
            
            if (newAnimationClips.length === 0) {
              reject(new Error('No valid animation clips could be created'))
              return
            }

            // Get current mixer or create new one if we have a model
            let activeMixer = mixerRef.current
            if (!activeMixer && currentModelRef.current) {
              activeMixer = new THREE.AnimationMixer(currentModelRef.current)
              mixerRef.current = activeMixer
            }

            // If we don't have a model yet, we'll store the animation clips for later
            if (!currentModelRef.current || !activeMixer) {
              console.log('⏳ No model loaded yet. Storing animation clips for when model is loaded.')
              
              // Store animation clips in a temporary place (we'll add this functionality)
              // For now, we'll just update the animations list without actions
              const updatedAnimations: Animation[] = [...animations]
              
              newAnimationClips.forEach((clip: THREE.AnimationClip, index: number) => {
                const name = clip.name || `Pending Animation ${index + 1}`
                
                // Check if animation with this name already exists
                const existingIndex = updatedAnimations.findIndex(anim => anim.name === name)
                
                let finalName = name
                if (existingIndex !== -1) {
                  finalName = `${name} (${Date.now()})`
                  clip.name = finalName
                }
                
                console.log(`💾 Storing animation for later: ${finalName}, Duration: ${clip.duration}s`)
                
                updatedAnimations.push({
                  name: finalName,
                  duration: clip.duration,
                  action: null // Will be created when model is loaded
                })
              })
              
              setAnimations(updatedAnimations)
              
              if (animations.length === 0 && updatedAnimations.length > 0) {
                setCurrentAnimation(updatedAnimations[0].name)
              }
              
              console.log('✅ Animation clips stored for when model is loaded')
              resolve()
              return
            }

            // Add new animations to existing ones (don't replace)
            const updatedAnimations: Animation[] = [...animations]
            
            newAnimationClips.forEach((clip: THREE.AnimationClip, index: number) => {
              const name = clip.name || `New Animation ${index + 1}`
              
              // Check if animation with this name already exists
              const existingIndex = updatedAnimations.findIndex(anim => anim.name === name)
              
              let finalName = name
              if (existingIndex !== -1) {
                // If name exists, add a suffix
                finalName = `${name} (${Date.now()})`
                clip.name = finalName
              }
              
              console.log(`➕ Adding animation: ${finalName}, Duration: ${clip.duration}s`)
              
              try {
                // IMPORTANT: Add the animation clip to the model itself first
                // This ensures the clip becomes part of the model's animation system
                if (currentModelRef.current) {
                  if (!currentModelRef.current.animations) {
                    currentModelRef.current.animations = []
                  }
                  currentModelRef.current.animations.push(clip)
                  console.log('✅ Added clip to model.animations array')
                }
                
                // Create action from the mixer
                const action = activeMixer!.clipAction(clip)
                
                // Set up action properly
                action.setLoop(THREE.LoopRepeat, Infinity)
                action.clampWhenFinished = false
                action.enabled = false
                action.reset()
                
                // Test the action to see if it has valid targets
                const tracks = clip.tracks
                let validTracks = 0
                
                // Helper function to find nodes recursively, with detailed bone structure logging
                const findAllNodesDeep = (obj: any, nodes: string[] = [], depth = 0, path = '') => {
                  const indent = '  '.repeat(depth)
                  if (obj.name) {
                    nodes.push(obj.name)
                    console.log(`${indent}Found node: ${obj.name} (${obj.type || 'Unknown'})`)
                  }
                  
                  if (obj.children && obj.children.length > 0) {
                    obj.children.forEach((child: any, index: number) => {
                      const childPath = path ? `${path}/${child.name || `child${index}`}` : (child.name || `child${index}`)
                      findAllNodesDeep(child, nodes, depth + 1, childPath)
                    })
                  }
                  return nodes
                }
                
                // Start deep search from the mixer root
                console.log('🔍 Performing deep node search...')
                let allSceneNodes = findAllNodesDeep(activeMixer!.getRoot())
                
                // For VRM models, also check VRM-specific bone names
                if (currentVRMRef.current) {
                  console.log('🔍 Checking VRM bone structure...')
                  
                  // Check VRM humanoid bones
                  const vrm = currentVRMRef.current
                  if (vrm.humanoid && vrm.humanoid.humanBones) {
                    const humanBones = vrm.humanoid.humanBones
                    console.log('🔍 VRM Humanoid bones:')
                    Object.entries(humanBones).forEach(([boneName, boneInfo]: [string, any]) => {
                      if (boneInfo && boneInfo.node && boneInfo.node.name) {
                        allSceneNodes.push(boneInfo.node.name)
                        console.log(`  - ${boneName}: ${boneInfo.node.name}`)
                      }
                    })
                  }
                  
                  // Check VRM scene structure
                  if (vrm.scene) {
                    console.log('🔍 VRM scene structure:')
                    const vrmSceneNodes = findAllNodesDeep(vrm.scene, [], 0, 'VRM')
                    allSceneNodes.push(...vrmSceneNodes)
                  }
                  
                  // Remove duplicates
                  allSceneNodes = [...new Set(allSceneNodes)]
                }
                
                console.log('🔍 Total unique nodes found:', allSceneNodes.length)
                console.log('🔍 Sample node names:', allSceneNodes.slice(0, 30))
                
                // Special handling for J_Bip_ bones often found in VRM animations
                const jBipNodes = allSceneNodes.filter(node => node.startsWith('J_Bip_') || node.includes('J_Bip_'))
                if (jBipNodes.length > 0) {
                  console.log('🔍 Found J_Bip_ bones:', jBipNodes)
                } else {
                  console.log('🔍 No J_Bip_ bones found, animation might need different mapping')
                }
                
                // More sophisticated track validation
                tracks.forEach(track => {
                  const trackName = track.name
                  const nodeName = trackName.split('.')[0] // Extract node name before property
                  
                  if (allSceneNodes.includes(nodeName)) {
                    validTracks++
                    console.log(`✅ Track "${trackName}" - found matching node "${nodeName}"`)
                  } else {
                    console.log(`❌ Track "${trackName}" - node "${nodeName}" not found`)
                    
                    // Try to find similar node names
                    const similarNodes = allSceneNodes.filter(node => 
                      node.toLowerCase().includes(nodeName.toLowerCase()) || 
                      nodeName.toLowerCase().includes(node.toLowerCase())
                    )
                    if (similarNodes.length > 0) {
                      console.log(`   Similar nodes: ${similarNodes.join(', ')}`)
                    }
                  }
                })
                
                const trackValidityRatio = validTracks / tracks.length
                console.log(`🔍 Animation "${finalName}" track validation:`, {
                  totalTracks: tracks.length,
                  validTracks,
                  ratio: trackValidityRatio
                })
                
                // For VRMA animations that were properly mapped, be more lenient with validation
                const isVRMAMapped = finalName.includes('VRMA') && !finalName.includes('raw')
                
                if (validTracks === 0) {
                  if (isVRMAMapped) {
                    console.warn(`⚠️ VRMA animation "${finalName}" appears to have no matching tracks, but will try to add anyway (VRM mapping may have occurred)`)
                    // For properly mapped VRMA animations, add them even if validation fails
                    // The Three-VRM createAnimationClip should have handled the mapping
                  } else {
                    console.warn(`⚠️ Animation "${finalName}" has no valid tracks and will be skipped`)
                    console.log('🔍 Scene node names:', allSceneNodes.slice(0, 20)) // Show first 20 nodes
                    console.log('🔍 Animation track names:', tracks.slice(0, 10).map(t => t.name)) // Show first 10 tracks
                    
                    // Still add to list but mark as incompatible
                    updatedAnimations.push({
                      name: `${finalName} (incompatible)`,
                      duration: clip.duration,
                      action: null
                    })
                    return // Skip creating action
                  }
                } else if (validTracks < tracks.length) {
                  console.warn(`⚠️ Animation "${finalName}" has ${tracks.length - validTracks} invalid track(s) out of ${tracks.length}`)
                }
                
                actionsRef.current[finalName] = action
                updatedAnimations.push({
                  name: finalName,
                  duration: clip.duration,
                  action
                })
                
                console.log(`✅ Successfully created action for "${finalName}"`)
                console.log('🔍 Model now has animations:', currentModelRef.current?.animations?.length || 0)
                
              } catch (error) {
                console.error(`❌ Failed to create action for animation "${finalName}":`, error)
                // Add as pending animation without action
                updatedAnimations.push({
                  name: finalName,
                  duration: clip.duration,
                  action: null
                })
              }
            })

            console.log(`✅ Added ${newAnimationClips.length} new animations (total: ${updatedAnimations.length})`)
            console.log('🔍 Actions in actionsRef after loading:', Object.keys(actionsRef.current))
            console.log('🔍 Updated animations:', updatedAnimations.map(anim => ({ name: anim.name, hasAction: !!anim.action })))
            
            // Update state with combined animations
            setAnimations(updatedAnimations)
            
            // If this is the first animation added, select and play it
            if (animations.length === 0 && updatedAnimations.length > 0) {
              const firstAnimation = updatedAnimations[0].name
              setCurrentAnimation(firstAnimation)
              setIsPlaying(false)
              setCurrentTime(0)
              
              // Auto-play the first animation if we have actions
              const firstAction = actionsRef.current[firstAnimation]
              if (firstAction) {
                setTimeout(() => {
                  firstAction.stop()
                  firstAction.reset()
                  firstAction.setLoop(THREE.LoopRepeat, Infinity)
                  firstAction.setEffectiveTimeScale(playbackSpeed)
                  firstAction.setEffectiveWeight(1.0)
                  firstAction.time = 0
                  firstAction.enabled = true
                  firstAction.paused = false
                  activeMixer!.setTime(0)
                  firstAction.play()
                  
                  setIsPlaying(true)
                  setCurrentTime(0)
                  
                  console.log('✅ Auto-playing first animation:', firstAnimation)
                }, 100)
              }
            } else {
              // If animations already exist, just select the first new one without auto-playing
              const firstNewAnimation = newAnimationClips[0].name || 'New Animation 1'
              setCurrentAnimation(firstNewAnimation)
              console.log('✅ New animations added, selected:', firstNewAnimation)
            }
            
            resolve()
          },
          (progress) => {
            console.log('Loading progress:', (progress.loaded / progress.total * 100) + '%')
          },
          (error) => {
            console.error('❌ Error loading animation file:', error)
            cleanup()
            reject(error)
          }
        )
      })
    } catch (error) {
      console.error('❌ Failed to load animation file:', error)
      throw error
    }
  }, [animations, playbackSpeed]) // Add animations to dependencies

  // Add function to load external animation file (including VRMA) - now adds instead of replacing
  const loadAnimationFile = useCallback(async (file: File) => {
    const url = URL.createObjectURL(file)
    return loadAnimationFromUrl(url, file.name, true)
  }, [loadAnimationFromUrl])

  return {
    animations,
    currentAnimation,
    isPlaying,
    currentTime,
    playbackSpeed,
    initializeAnimations,
    playAnimation,
    pauseAnimation,
    resumeAnimation,
    stopAnimation,
    setAnimationTime,
    changePlaybackSpeed,
    updateTime,
    setCurrentAnimation,
    resetAnimationState,
    clearAllReferences,
    loadAnimationFile,
    loadAnimationFromUrl,
    currentMixer: mixerRef.current // Export current mixer
  }
}

// %%%%%LAST%%%%%