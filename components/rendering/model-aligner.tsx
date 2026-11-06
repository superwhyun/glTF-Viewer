"use client"

import { useLayoutEffect, type RefObject } from "react"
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

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container || !(camera instanceof THREE.PerspectiveCamera) || !width || !height) return

    const bounds = normalizeModel(container, scene)
    if (!bounds) return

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
    }
  }, [scene, containerRef, camera, controls, width, height])

  return null
}
