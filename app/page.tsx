"use client"

import { useState, useCallback, useEffect, useRef } from "react"
import ModelViewer from "@/components/model-viewer"
import FileDropZone from "@/components/file-drop-zone"
import { InfoSidebar } from "@/components/layout/info-sidebar"
import { WireframeToggle } from "@/components/rendering/wireframe-toggle"
import { LightingControls } from "@/components/rendering/lighting-controls"
import { useAnimation } from "@/hooks/use-animation"
import { useSceneGraph } from "@/hooks/use-scene-graph"
import { useMaterial } from "@/hooks/use-material"
import { useTexture } from "@/hooks/use-texture"
import { VRM } from "@pixiv/three-vrm"
import {
  isTauriEnv,
  isSupportedModelPath,
  prepareLocalModel,
  takePendingOpenFiles,
  listenOpenFiles,
  listenNativeFileDrop,
} from "@/lib/desktop-bridge"

export default function Home() {
  const [modelUrl, setModelUrl] = useState<string | null>(null)
  const [fileName, setFileName] = useState<string>("")
  const [fileSize, setFileSize] = useState<number>(0)
  const [modelData, setModelData] = useState<any>(null)
  const [wireframe, setWireframe] = useState<boolean>(false)
  const [vrmData, setVrmData] = useState<VRM | null>(null)
  const [lightingConfig, setLightingConfig] = useState({
    intensity: 0.5,
    environmentEnabled: true,
    ambientLightEnabled: true,
    directionalLightEnabled: true,
    colorTemperature: 6500
  })
  const [nativeDragging, setNativeDragging] = useState<boolean>(false)
  const modelUrlRef = useRef<string | null>(null)
  modelUrlRef.current = modelUrl
  const loadRequestIdRef = useRef<number>(0)
  const lastOpenedRef = useRef<{ path: string; at: number } | null>(null)
  
  // Use animation hook at the top level
  const {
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
    setCurrentAnimation,
    updateTime,
    resetAnimationState,
    clearAllReferences,
    loadAnimationFile,
    loadAnimationFromUrl,
    currentMixer
  } = useAnimation()

  // Use scene graph hook
  const {
    sceneGraph,
    selectedNode,
    expandedNodes,
    parseSceneGraph,
    toggleNodeExpanded,
    toggleNodeVisibility,
    selectNode
  } = useSceneGraph()

  // Use material hook
  const {
    materials,
    selectedMaterial,
    extractMaterials,
    selectMaterial,
    toggleMaterialVisibility
  } = useMaterial()

  // Use texture hook
  const {
    textures,
    selectedTexture,
    selectedTextureInfo,
    texturesByType,
    extractTextures,
    selectTexture
  } = useTexture()

  // Add a function to clear model references completely
  const clearModelReferences = useCallback(() => {
    // This function should be used when the model is completely closed
    // Reset all animation state including model references
    clearAllReferences()
  }, [clearAllReferences])

  const handleFileDrop = async (file: File) => {
    // Reset animation state before loading new model
    console.log('🔄 New model being loaded, resetting animation state...')
    clearModelReferences()
    
    // Revoke the old blob URL if it exists to prevent memory leaks
    if (modelUrl && modelUrl.startsWith("blob:")) {
      URL.revokeObjectURL(modelUrl)
    }

    // Create a URL for the dropped file
    const url = URL.createObjectURL(file)
    setModelUrl(url)
    setFileName(file.name)
    setFileSize(file.size)

    // Parse model data for GLB files
    if (file.name.endsWith('.glb') || file.name.endsWith('.vrm')) {
      try {
        const arrayBuffer = await file.arrayBuffer()
        
        if (file.name.endsWith('.vrm')) {
          // Handle VRM files (which are GLB files with VRM extensions)
          const dataView = new DataView(arrayBuffer)
          const magic = dataView.getUint32(0, true)
          
          if (magic === 0x46546C67) { // "glTF" magic number
            // Extract JSON chunk from GLB
            const jsonChunkLength = dataView.getUint32(12, true)
            const jsonChunkType = dataView.getUint32(16, true)
            
            if (jsonChunkType === 0x4E4F534A) { // "JSON" chunk
              const jsonData = new TextDecoder().decode(
                arrayBuffer.slice(20, 20 + jsonChunkLength)
              )
              const gltfData = JSON.parse(jsonData)
              console.log('Parsed VRM/GLB JSON data:', gltfData)
              setModelData(gltfData)
            }
          }
        } else {
          // Handle regular GLB files
          const dataView = new DataView(arrayBuffer)
          const magic = dataView.getUint32(0, true)
          const version = dataView.getUint32(4, true)
          const length = dataView.getUint32(8, true)
          
          if (magic === 0x46546C67) { // "glTF" magic number
            // Try to extract JSON chunk for more detailed info
            try {
              const jsonChunkLength = dataView.getUint32(12, true)
              const jsonChunkType = dataView.getUint32(16, true)
              
              if (jsonChunkType === 0x4E4F534A) { // "JSON" chunk
                const jsonData = new TextDecoder().decode(
                  arrayBuffer.slice(20, 20 + jsonChunkLength)
                )
                const gltfData = JSON.parse(jsonData)
                console.log('Parsed GLB JSON data:', gltfData)
                setModelData(gltfData)
              } else {
                // Fallback to basic info
                setModelData({
                  asset: {
                    version: `${version}`
                  }
                })
              }
            } catch (parseError) {
              console.warn('Could not parse GLB JSON chunk:', parseError)
              setModelData({
                asset: {
                  version: `${version}`
                }
              })
            }
          }
        }
      } catch (error) {
        console.error('Error parsing GLB/VRM file:', error)
      }
    } else if (file.name.endsWith('.gltf')) {
      try {
        const text = await file.text()
        const gltfData = JSON.parse(text)
        setModelData(gltfData)
      } catch (error) {
        console.error('Error parsing GLTF file:', error)
      }
    }
  }

  const handleLocalFilePath = useCallback(async (
    filePath: string,
    options?: { asAnimation?: boolean }
  ) => {
    if (!isSupportedModelPath(filePath)) {
      console.warn('⚠️ Unsupported file type:', filePath)
      return
    }

    const now = Date.now()
    if (
      !options?.asAnimation &&
      lastOpenedRef.current &&
      lastOpenedRef.current.path === filePath &&
      now - lastOpenedRef.current.at < 500
    ) {
      return
    }
    if (!options?.asAnimation) {
      lastOpenedRef.current = { path: filePath, at: now }
    }

    const requestId = ++loadRequestIdRef.current

    try {
      const prepared = await prepareLocalModel(filePath)
      if (requestId !== loadRequestIdRef.current) {
        return
      }

      const isVrmaFile = prepared.fileName.toLowerCase().endsWith('.vrma')
      const shouldLoadAsAnimation =
        Boolean(options?.asAnimation) || (Boolean(modelUrlRef.current) && isVrmaFile)

      if (shouldLoadAsAnimation) {
        console.log('🎭 Loading local animation file:', prepared.fileName)
        await loadAnimationFromUrl(prepared.url, prepared.fileName, false)
        return
      }

      console.log('🔄 Loading local model via desktop bridge:', prepared.fileName)
      clearModelReferences()

      if (modelUrlRef.current && modelUrlRef.current.startsWith("blob:")) {
        URL.revokeObjectURL(modelUrlRef.current)
      }

      setVrmData(null)
      setModelUrl(prepared.url)
      setFileName(prepared.fileName)
      setFileSize(prepared.fileSize)
      setModelData(prepared.modelData)
    } catch (error) {
      console.error('❌ Failed to open local file:', filePath, error)
    }
  }, [clearModelReferences, loadAnimationFromUrl])

  const handleLocalFilePathRef = useRef(handleLocalFilePath)
  handleLocalFilePathRef.current = handleLocalFilePath

  // Subscribe to Tauri desktop events once on mount (Finder open-with, cold launch queue, native drag & drop)
  useEffect(() => {
    if (!isTauriEnv()) return

    let active = true
    let unlistenOpen: (() => void) | null = null
    let unlistenDrop: (() => void) | null = null

    const openIncomingPaths = async (paths: string[]) => {
      const supported = paths.filter(isSupportedModelPath)
      if (supported.length === 0) return

      // If multiple files arrive together (e.g. a VRM and a VRMA), load primary model first
      const primaryModel = supported.find((p) => !p.toLowerCase().endsWith('.vrma'))
      if (primaryModel) {
        await handleLocalFilePathRef.current(primaryModel)
      } else {
        await handleLocalFilePathRef.current(supported[0])
      }
    }

    void (async () => {
      try {
        // Register event listeners BEFORE draining pending cold-launch files to prevent race windows
        const openUnlisten = await listenOpenFiles((paths) => {
          void openIncomingPaths(paths)
        })
        if (!active) {
          openUnlisten()
          return
        }
        unlistenOpen = openUnlisten

        const dropUnlisten = await listenNativeFileDrop({
          onEnter: () => setNativeDragging(true),
          onLeave: () => setNativeDragging(false),
          onDrop: (paths, position) => {
            setNativeDragging(false)
            const supported = paths.filter(isSupportedModelPath)
            if (supported.length === 0) return

            let droppedOnAnimationZone = false
            if (position && typeof document !== "undefined") {
              const dpr = window.devicePixelRatio || 1
              const candidates: Array<[number, number]> = [
                [position.x, position.y],
                [position.x / dpr, position.y / dpr],
              ]
              for (const [cx, cy] of candidates) {
                const el = document.elementFromPoint(cx, cy)
                if (el?.closest('[data-animation-dropzone="true"]')) {
                  droppedOnAnimationZone = true
                  break
                }
              }
            }

            if (droppedOnAnimationZone && modelUrlRef.current) {
              void handleLocalFilePathRef.current(supported[0], { asAnimation: true })
            } else {
              void openIncomingPaths(supported)
            }
          },
        })
        if (!active) {
          dropUnlisten()
          return
        }
        unlistenDrop = dropUnlisten

        const pending = await takePendingOpenFiles()
        if (active && pending.length > 0) {
          await openIncomingPaths(pending)
        }
      } catch (error) {
        console.error('❌ Failed to initialize Tauri desktop listeners:', error)
      }
    })()

    return () => {
      active = false
      if (unlistenOpen) unlistenOpen()
      if (unlistenDrop) unlistenDrop()
    }
  }, [])

  const handleCloseModel = () => {
    // Reset animation state when closing model - clear everything including model references
    console.log('🔄 Model being closed, completely clearing animation state...')
    clearModelReferences()
    
    if (modelUrl && modelUrl.startsWith("blob:")) {
      URL.revokeObjectURL(modelUrl)
    }
    setModelUrl(null)
    setFileName("")
    setFileSize(0)
    setModelData(null)
    setVrmData(null)
    setWireframe(false)
    setLightingConfig({
      intensity: 0.5,
      environmentEnabled: true,
      ambientLightEnabled: true,
      directionalLightEnabled: true,
      colorTemperature: 6500
    })
  }

  const handleAnimationInit = useCallback((gltf: any, mixer: any) => {
    initializeAnimations(gltf, mixer)
  }, [initializeAnimations])

  const handleAnimationUpdate = useCallback(() => {
    updateTime()
  }, [updateTime])

  const handleSceneReady = useCallback(async (scene: any, gltf: any) => {
    parseSceneGraph(scene, gltf)
    extractMaterials(scene)
    await extractTextures(scene)
  }, [parseSceneGraph, extractMaterials, extractTextures])

  const handleVRMLoad = useCallback((vrm: VRM) => {
    console.log('🤖 VRM loaded in main page:', vrm)
    setVrmData(vrm)
  }, [])

  // Lighting control handlers
  const handleLightingChange = (updates: Partial<typeof lightingConfig>) => {
    setLightingConfig(prev => ({ ...prev, ...updates }))
  }
  // Animation controls with external animation loading
  const animationControls = {
    onPlay: () => {
      if (isPlaying) {
        pauseAnimation()
      } else {
        // Check if we should resume or start fresh
        if (currentAnimation && currentTime > 0) {
          resumeAnimation()
        } else {
          playAnimation()
        }
      }
    },
    onPause: pauseAnimation,
    onStop: stopAnimation,
    onAnimationChange: (name: string) => {
      setCurrentAnimation(name)
      playAnimation(name)
    },
    onTimeChange: setAnimationTime,
    onSpeedChange: changePlaybackSpeed,
    onAnimationFileDrop: async (file: File) => {
      try {
        console.log('📁 Attempting to load animation file:', file.name)
        await loadAnimationFile(file)
        console.log('✅ Animation file loaded successfully')
      } catch (error) {
        console.error('❌ Failed to load animation file:', error)
        
        // Show user-friendly error message
        const errorMessage = error instanceof Error 
          ? error.message 
          : 'Unknown error occurred while loading animation file'
        
        // For now, we'll log the error. In a real app, you'd show a toast notification
        console.error('User-facing error:', `Failed to load animation: ${errorMessage}`)
        
        // Could implement a toast notification system here:
        // toast.error(`Failed to load animation: ${errorMessage}`)
      }
    },
    onAnimationPathDrop: async (filePath: string) => {
      await handleLocalFilePath(filePath, { asAnimation: true })
    }
  }

  // Animation data for the sidebar
  const animationData = {
    animations,
    currentAnimation,
    isPlaying,
    currentTime,
    playbackSpeed
  }

  // Scene graph data for the sidebar
  const sceneGraphData = {
    sceneGraph,
    selectedNode,
    expandedNodes,
    onNodeSelect: selectNode,
    onNodeToggle: toggleNodeExpanded,
    onVisibilityToggle: (nodeId: string) => toggleNodeVisibility(nodeId, sceneGraph)
  }

  // Material data for the sidebar
  const materialData = {
    materials,
    selectedMaterial,
    onMaterialSelect: selectMaterial,
    onMaterialVisibilityToggle: toggleMaterialVisibility
  }

  // Texture data for the sidebar
  const textureData = {
    textures,
    texturesByType,
    selectedTexture,
    selectedTextureInfo,
    onTextureSelect: selectTexture
  }

  // Lighting data for the sidebar
  const lightingData = {
    ...lightingConfig,
    onIntensityChange: (intensity: number) => handleLightingChange({ intensity }),
    onEnvironmentToggle: (environmentEnabled: boolean) => handleLightingChange({ environmentEnabled }),
    onAmbientLightToggle: (ambientLightEnabled: boolean) => handleLightingChange({ ambientLightEnabled }),
    onDirectionalLightToggle: (directionalLightEnabled: boolean) => handleLightingChange({ directionalLightEnabled }),
    onColorTemperatureChange: (colorTemperature: number) => handleLightingChange({ colorTemperature })
  }

  return (
    <main className="flex h-screen bg-gray-50 dark:bg-gray-900 overflow-hidden">
      {!modelUrl ? (
        <div className="flex-1 flex flex-col items-center justify-center p-4">
          <h1 className="text-3xl font-bold mb-6 text-center">
            3D Model Viewer (GLTF/GLB/VRM/VRMA)
          </h1>
          <FileDropZone
            onFileDrop={handleFileDrop}
            onFilePathSelect={(filePath) => void handleLocalFilePath(filePath)}
            externalIsDragging={nativeDragging}
          />
          <footer className="mt-8 text-center text-sm text-gray-500 dark:text-gray-400">
            <p>Drag and drop a GLTF, GLB, VRM, or VRMA file to view it in 3D</p>
            <p className="mt-1">Use mouse to rotate, scroll to zoom, and right-click to pan</p>
          </footer>
        </div>
      ) : (
        <div className="responsive-container flex min-w-0 overflow-hidden">
          {/* Main Viewer Area */}
          <div className="viewer-container responsive-container">
            {/* Header with controls */}
            <div className="bg-white dark:bg-gray-800 p-3 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center flex-shrink-0">
              <div className="flex items-center gap-4 min-w-0">
                <h2 className="text-lg font-medium truncate max-w-md">{fileName}</h2>
                <WireframeToggle onToggle={setWireframe} />
                {/* Lighting Controls will be in sidebar */}
              </div>
              <button
                onClick={handleCloseModel}
                className="px-3 py-1 bg-red-100 text-red-600 hover:bg-red-200 dark:bg-red-900 dark:text-red-300 dark:hover:bg-red-800 rounded-md text-sm transition-colors flex-shrink-0"
              >
                Close Model
              </button>
            </div>

            {/* 3D Viewer */}
            <div className={`flex-1 bg-gray-100 dark:bg-gray-800 overflow-hidden min-h-0 ${nativeDragging ? "ring-2 ring-inset ring-blue-500" : ""}`}>
              <ModelViewer 
                modelUrl={modelUrl} 
                fileName={fileName}
                onFileDrop={handleFileDrop}
                wireframe={wireframe}
                onAnimationInit={handleAnimationInit}
                onAnimationUpdate={handleAnimationUpdate}
                onSceneReady={handleSceneReady}
                onVRMLoad={handleVRMLoad}
                lightingConfig={lightingConfig}
                isAnimationPlaying={isPlaying}
                showPerformanceMonitor={false}
                externalMixer={currentMixer}
              />
            </div>
          </div>

          {/* Info Sidebar */}
          <div className="sidebar-container">
            <InfoSidebar 
              fileName={fileName}
              fileSize={fileSize}
              modelData={modelData}
              vrmData={vrmData}
              animationData={animationData}
              onAnimationControl={animationControls}
              sceneGraphData={sceneGraphData}
              materialData={materialData}
              textureData={textureData}
              lightingData={lightingData}
              isOpen={true}
            />
          </div>
        </div>
      )}
    </main>
  )
}

// %%%%%LAST%%%%%