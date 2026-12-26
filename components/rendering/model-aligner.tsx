"use client"

import { useLayoutEffect, useRef, type RefObject } from "react"
import { useThree } from "@react-three/fiber"
import * as THREE from "three"
import { calculateCameraFit, normalizeModel } from "@/lib/model-framing"

interface ModelAlignerProps {
  scene: THREE.Object3D
  containerRef: RefObject<THREE.Group | null>
}

interface FramingControls {
  target: THREE.Vector3
  minDistance: number
  maxDistance: number
  update: () => void
}

export function ModelAligner({ scene, containerRef }: ModelAlignerProps) {
  const camera = useThree((state) => state.camera)
  const controls = useThree((state) => state.controls) as unknown as FramingControls | null
  const { width, height } = useThree((state) => state.size)
  const alignedSceneRef = useRef<THREE.Object3D | null>(null)
  const cachedBoundsRef = useRef<THREE.Box3 | null>(null)
  const appliedControlsSceneRef = useRef<THREE.Object3D | null>(null)

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container || !(camera instanceof THREE.PerspectiveCamera) || width < 10 || height < 10) {
      return
    }

    const isNewScene = alignedSceneRef.current !== scene
    let bounds = cachedBoundsRef.current

    if (isNewScene || !bounds) {
      bounds = normalizeModel(container, scene)
      if (!bounds) return
      alignedSceneRef.current = scene
      cachedBoundsRef.current = bounds
      appliedControlsSceneRef.current = null
    } else if (!controls || appliedControlsSceneRef.current === scene) {
      // Already aligned and controls are already bound for this scene
      return
    }

    const fit = calculateCameraFit(bounds, camera.fov, width / height)
    camera.position.copy(fit.position)
    camera.near = fit.near
    camera.far = fit.far
    camera.lookAt(fit.target)
    camera.updateProjectionMatrix()

    if (controls) {
      controls.target.copy(fit.target)
      controls.minDistance = fit.minDistance
      controls.maxDistance = fit.maxDistance
      controls.update()
      appliedControlsSceneRef.current = scene
    }
  }, [scene, containerRef, camera, controls, width, height])

  return null
}
