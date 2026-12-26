import { useEffect, useRef } from "react"
import { useGLTF } from "@react-three/drei"
import * as THREE from "three"
import { VRM, VRMLoaderPlugin } from "@pixiv/three-vrm"

interface VRMModelProps {
  url: string
  onLoad: (vrm: VRM) => void
  onError?: (error: Error) => void
}

export function VRMModel({ url, onLoad, onError }: VRMModelProps) {
  const vrmRef = useRef<VRM>()
  const { scene, animations } = useGLTF(url, '/draco/', true, (loader) => {
    // Install VRM plugin to the GLTF loader
    loader.register((parser) => new VRMLoaderPlugin(parser))
  })

  useEffect(() => {
    if (!scene) return

    const handleVRMLoad = async () => {
      try {
        // Find VRM instance in the loaded scene
        const vrm = scene.userData.vrm as VRM
        
        if (vrm) {
          vrmRef.current = vrm
          console.log('🤖 VRM model loaded:', vrm)
          onLoad(vrm)
        } else {
          throw new Error('VRM data not found in loaded scene')
        }
      } catch (error) {
        console.error('❌ Error loading VRM:', error)
        if (onError) onError(error as Error)
      }
    }

    handleVRMLoad()
  }, [scene, onLoad, onError])

  return <primitive object={scene} />
}

// %%%%%LAST%%%%%