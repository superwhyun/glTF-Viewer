import * as THREE from "three"

// Precise bounds include skinning and morph targets instead of just raw geometry.
export function measureModelBounds(scene: THREE.Object3D) {
  scene.updateWorldMatrix(true, false)
  // SkinnedMesh updates its inverse bind matrix in updateMatrixWorld.
  scene.updateMatrixWorld(true)
  scene.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) {
      (object as THREE.SkinnedMesh).skeleton.update()
    }
  })
  return new THREE.Box3().setFromObject(scene, true)
}

export function normalizeModel(container: THREE.Group, scene: THREE.Object3D) {
  // Only change the display wrapper; animation tracks retain their original root.
  container.position.set(0, 0, 0)
  container.scale.setScalar(1)
  const bounds = measureModelBounds(scene)
  const size = bounds.getSize(new THREE.Vector3())
  const maxDimension = Math.max(size.x, size.y, size.z)
  if (bounds.isEmpty() || !Number.isFinite(maxDimension) || maxDimension <= 0) {
    return null
  }

  const scale = 3 / maxDimension
  const center = bounds.getCenter(new THREE.Vector3())
  container.scale.setScalar(scale)
  container.position.copy(center).multiplyScalar(-scale)
  container.updateWorldMatrix(true, true)
  return measureModelBounds(scene)
}

export function calculateCameraFit(bounds: THREE.Box3, fov: number, aspect: number) {
  const target = bounds.getCenter(new THREE.Vector3())
  const radius = bounds.getSize(new THREE.Vector3()).length() / 2
  const verticalHalfFov = THREE.MathUtils.degToRad(fov) / 2
  const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * aspect)
  const distance = radius / Math.sin(Math.min(verticalHalfFov, horizontalHalfFov)) * 1.2
  const position = new THREE.Vector3(1, 0.7, 1)
    .normalize().multiplyScalar(distance).add(target)
  const maxDistance = distance * 20

  return {
    target,
    position,
    minDistance: radius * 0.05,
    maxDistance,
    near: Math.max(radius / 1000, 0.0001),
    far: maxDistance + radius * 4,
  }
}
