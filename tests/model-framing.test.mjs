import assert from "node:assert/strict"
import { test } from "node:test"
import * as THREE from "three"
import { measureModelBounds, normalizeModel, calculateCameraFit } from "../lib/model-framing.ts"

const close = (actual, expected, tolerance = 1e-5) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`)

test("measures a skinned mesh under a 0.01 armature at its rendered size", () => {
  const armature = new THREE.Group()
  armature.scale.setScalar(0.01)
  const bone = new THREE.Bone()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0.6, 0, 0, 0, 1.1, 0], 3))
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Array(12).fill(0), 4))
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4))
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial())
  armature.add(mesh, bone)
  armature.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton([bone], [new THREE.Matrix4().makeScale(100, 100, 100)]), new THREE.Matrix4())
  const container = new THREE.Group()
  container.add(armature)

  close(measureModelBounds(armature).getSize(new THREE.Vector3()).y, 1.1)
  const bounds = normalizeModel(container, armature)
  close(bounds.getSize(new THREE.Vector3()).y, 3)
  close(bounds.getCenter(new THREE.Vector3()).length(), 0)
  close(armature.scale.x, 0.01)
})

test("normalizes tiny, large, and offset models without changing their root", () => {
  for (const size of [0.000001, 0.011, 1.1, 100, 1000000]) {
    const scene = new THREE.Group()
    scene.position.set(size * 2, -size * 4, size)
    scene.scale.set(2, 3, 1)
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(size, size, size)))
    const original = scene.matrix.clone()
    scene.updateMatrix()
    original.copy(scene.matrix)
    const container = new THREE.Group()
    container.add(scene)
    for (let i = 0; i < 2; i++) {
      const bounds = normalizeModel(container, scene)
      close(Math.max(...bounds.getSize(new THREE.Vector3()).toArray()), 3)
      close(bounds.getCenter(new THREE.Vector3()).length(), 0)
      assert.deepEqual(scene.matrix.elements, original.elements)
    }
  }
})

test("root animation does not overwrite the display scale", () => {
  const scene = new THREE.Group()
  scene.name = "AnimatedRoot"
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
  const container = new THREE.Group()
  container.add(scene)
  normalizeModel(container, scene)
  const mixer = new THREE.AnimationMixer(scene)
  mixer.clipAction(new THREE.AnimationClip("root-scale", 1, [
    new THREE.VectorKeyframeTrack(".scale", [0, 1], [1, 1, 1, 2, 2, 2]),
  ])).play()
  mixer.update(0.5)
  close(container.scale.x, 3)
  close(scene.scale.x, 1.5)
})

test("fits portrait and landscape viewports and permits substantial zoom out", () => {
  const bounds = new THREE.Box3(new THREE.Vector3(-1, -1.5, -0.5), new THREE.Vector3(1, 1.5, 0.5))
  for (const aspect of [0.3, 1, 2.5]) {
    const fit = calculateCameraFit(bounds, 45, aspect)
    const camera = new THREE.PerspectiveCamera(45, aspect, fit.near, fit.far)
    camera.position.copy(fit.position)
    camera.lookAt(fit.target)
    camera.updateMatrixWorld(true)
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
          const point = new THREE.Vector3(x, y, z).project(camera)
          assert.ok(Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && Math.abs(point.z) < 1)
        }
      }
    }
    const distance = camera.position.distanceTo(fit.target)
    assert.ok(fit.minDistance < distance && fit.maxDistance >= distance * 10)
    assert.ok(fit.far > fit.maxDistance + bounds.getSize(new THREE.Vector3()).length())
  }
})

test("ignores empty and zero-size scenes", () => {
  const container = new THREE.Group()
  const scene = new THREE.Group()
  container.add(scene)
  assert.equal(normalizeModel(container, scene), null)
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(0, 0, 0)))
  assert.equal(normalizeModel(container, scene), null)
})
