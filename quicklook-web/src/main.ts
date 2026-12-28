import * as THREE from "three"
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js"
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js"
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js"
import { VRMLoaderPlugin, type VRM } from "@pixiv/three-vrm"
import { calculateCameraFit, normalizeModel } from "../../lib/model-framing"

interface LoadRequest {
  url: string
  name: string
  ext: string
  size?: number
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        quicklook?: {
          postMessage: (payload: { type: "ready" | "error"; message?: string }) => void
        }
      }
    }
    __GLTF_QUICKLOOK__?: {
      loadModel: (request: LoadRequest) => void
    }
  }
}

const viewport = document.getElementById("viewport") as HTMLDivElement
const infoPill = document.getElementById("info-pill") as HTMLDivElement
const formatBadge = document.getElementById("format-badge") as HTMLSpanElement
const fileNameEl = document.getElementById("file-name") as HTMLSpanElement
const fileStatsEl = document.getElementById("file-stats") as HTMLSpanElement
const noticeEl = document.getElementById("notice") as HTMLDivElement
const toolbar = document.getElementById("toolbar") as HTMLDivElement
const btnPlay = document.getElementById("btn-play") as HTMLButtonElement
const btnWireframe = document.getElementById("btn-wireframe") as HTMLButtonElement
const btnGrid = document.getElementById("btn-grid") as HTMLButtonElement
const btnReset = document.getElementById("btn-reset") as HTMLButtonElement
const loadingOverlay = document.getElementById("loading-overlay") as HTMLDivElement
const loadingLabel = document.getElementById("loading-label") as HTMLDivElement
const errorOverlay = document.getElementById("error-overlay") as HTMLDivElement
const errorTitle = document.getElementById("error-title") as HTMLDivElement
const errorDetail = document.getElementById("error-detail") as HTMLDivElement

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(45, Math.max(viewport.clientWidth, 1) / Math.max(viewport.clientHeight, 1), 0.01, 1000)
camera.position.set(2.5, 1.8, 2.5)

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: true,
  powerPreference: "high-performance",
})
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.setSize(Math.max(viewport.clientWidth, 1), Math.max(viewport.clientHeight, 1))
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.0
viewport.appendChild(renderer.domElement)

const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.07
controls.enablePan = true
controls.screenSpacePanning = true

// Balanced lighting matching the main viewer while keeping VRM/MToon clear
const ambientLight = new THREE.AmbientLight(0xffffff, 0.55)
scene.add(ambientLight)

const keyLight = new THREE.DirectionalLight(0xffffff, 1.15)
keyLight.position.set(8, 10, 6)
scene.add(keyLight)

const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.45)
rimLight.position.set(-8, 6, -6)
scene.add(rimLight)

const gridHelper = new THREE.GridHelper(6, 12, 0x64748b, 0x94a3b8)
const gridMaterials = Array.isArray(gridHelper.material) ? gridHelper.material : [gridHelper.material]
gridMaterials.forEach((mat) => {
  mat.transparent = true
  mat.opacity = 0.35
})
gridHelper.visible = false
scene.add(gridHelper)

// Load bundled HDRI environment asynchronously (non-blocking)
const pmremGenerator = new THREE.PMREMGenerator(renderer)
pmremGenerator.compileEquirectangularShader()
new RGBELoader().load(
  "./hdri/potsdamer_platz_1k.hdr",
  (texture) => {
    const envRT = pmremGenerator.fromEquirectangular(texture)
    scene.environment = envRT.texture
    texture.dispose()
  },
  undefined,
  () => {
    // Fallback to direct lights only if HDRI is unavailable
  }
)

const dracoLoader = new DRACOLoader()
dracoLoader.setDecoderPath("./draco/")

let activeRoot: THREE.Group | null = null
let activeMixer: THREE.AnimationMixer | null = null
let activeVrm: VRM | null = null
let activeBounds: THREE.Box3 | null = null
let isPlaying = true
let isWireframe = false
let activeLoadId = 0
const clock = new THREE.Clock()

function notifyHost(type: "ready" | "error", message?: string) {
  try {
    window.webkit?.messageHandlers?.quicklook?.postMessage({ type, message })
  } catch {
    // Ignore when opened outside WKWebView
  }
}

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ""
  const units = ["B", "KB", "MB", "GB"]
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function disposeCurrentModel() {
  if (activeMixer) {
    activeMixer.stopAllAction()
    activeMixer = null
  }
  activeVrm = null
  activeBounds = null

  if (!activeRoot) return
  scene.remove(activeRoot)
  activeRoot.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (mesh.geometry) {
      mesh.geometry.dispose()
    }
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
    materials.forEach((material) => {
      for (const value of Object.values(material)) {
        if (value && typeof value === "object" && "isTexture" in value && (value as THREE.Texture).isTexture) {
          ;(value as THREE.Texture).dispose()
        }
      }
      material.dispose()
    })
  })
  activeRoot = null
}

function applyCameraFit(bounds: THREE.Box3) {
  const aspect = Math.max(viewport.clientWidth, 1) / Math.max(viewport.clientHeight, 1)
  const fit = calculateCameraFit(bounds, camera.fov, aspect)
  camera.position.copy(fit.position)
  camera.near = fit.near
  camera.far = fit.far
  camera.lookAt(fit.target)
  camera.updateProjectionMatrix()

  controls.target.copy(fit.target)
  controls.minDistance = fit.minDistance
  controls.maxDistance = fit.maxDistance
  controls.update()

  gridHelper.position.y = bounds.min.y
}

function applyWireframe(enabled: boolean) {
  isWireframe = enabled
  btnWireframe.classList.toggle("active", enabled)
  if (!activeRoot) return
  activeRoot.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !mesh.material) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    materials.forEach((mat) => {
      if ("wireframe" in mat) {
        ;(mat as THREE.MeshStandardMaterial).wireframe = enabled
      }
    })
  })
}

function buildSkeletonVisualizer(root: THREE.Object3D): THREE.Group | null {
  root.updateWorldMatrix(true, true)
  const points: THREE.Vector3[] = []
  const nodeMap = new Map<THREE.Object3D, THREE.Vector3>()

  root.traverse((obj) => {
    if (obj === root) return
    const pos = new THREE.Vector3()
    obj.getWorldPosition(pos)
    nodeMap.set(obj, pos)
    points.push(pos)
  })

  if (points.length === 0) return null

  const helperGroup = new THREE.Group()
  const linePositions: number[] = []
  const jointGeo = new THREE.SphereGeometry(0.025, 10, 10)
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.4, metalness: 0.1 })

  nodeMap.forEach((pos, obj) => {
    const joint = new THREE.Mesh(jointGeo, jointMat)
    joint.position.copy(pos)
    helperGroup.add(joint)

    if (obj.parent && nodeMap.has(obj.parent)) {
      const parentPos = nodeMap.get(obj.parent)!
      linePositions.push(parentPos.x, parentPos.y, parentPos.z, pos.x, pos.y, pos.z)
    }
  })

  if (linePositions.length > 0) {
    const lineGeo = new THREE.BufferGeometry()
    lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(linePositions, 3))
    const lineMat = new THREE.LineBasicMaterial({ color: 0x60a5fa })
    helperGroup.add(new THREE.LineSegments(lineGeo, lineMat))
  }

  return helperGroup
}

function inspectSceneStats(root: THREE.Object3D) {
  let meshCount = 0
  let triangleCount = 0
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    meshCount += 1
    mesh.frustumCulled = !(mesh as THREE.SkinnedMesh).isSkinnedMesh
    const geometry = mesh.geometry
    if (geometry) {
      if (geometry.index) {
        triangleCount += geometry.index.count / 3
      } else if (geometry.attributes.position) {
        triangleCount += geometry.attributes.position.count / 3
      }
    }
  })
  return { meshCount, triangleCount: Math.round(triangleCount) }
}

function showError(title: string, detail: string) {
  loadingOverlay.classList.add("hidden")
  toolbar.classList.add("hidden")
  noticeEl.classList.remove("visible")
  errorTitle.textContent = title
  errorDetail.textContent = detail
  errorOverlay.classList.remove("hidden")
  notifyHost("error", detail)
}

function showNotice(message: string) {
  noticeEl.textContent = message
  noticeEl.classList.add("visible")
}

function loadModel(request: LoadRequest) {
  const loadId = ++activeLoadId
  disposeCurrentModel()

  const ext = (request.ext || request.name.split(".").pop() || "glb").toLowerCase()
  const isVrm = ext === "vrm"
  const isVrma = ext === "vrma"

  errorOverlay.classList.add("hidden")
  noticeEl.classList.remove("visible")
  loadingOverlay.classList.remove("hidden")
  loadingLabel.textContent = `Loading ${request.name || "3D model"}…`

  infoPill.style.display = "inline-flex"
  formatBadge.textContent = ext.toUpperCase()
  fileNameEl.textContent = request.name || "Model"
  fileStatsEl.textContent = formatBytes(request.size)

  const missingExternalUrls: string[] = []
  const loadingManager = new THREE.LoadingManager()
  loadingManager.onError = (failedUrl) => {
    if (failedUrl !== request.url) {
      missingExternalUrls.push(failedUrl)
    }
  }

  const loader = new GLTFLoader(loadingManager)
  loader.setDRACOLoader(dracoLoader)
  if (isVrm) {
    loader.register((parser) => new VRMLoaderPlugin(parser))
  }

  loader.load(
    request.url,
    (gltf: GLTF) => {
      if (loadId !== activeLoadId) return

      const modelScene = gltf.scene
      const stats = inspectSceneStats(modelScene)

      const container = new THREE.Group()
      container.add(modelScene)

      // Handle meshless files such as .vrma animation clips
      let skeletonHelper: THREE.Group | null = null
      if (stats.meshCount === 0) {
        skeletonHelper = buildSkeletonVisualizer(modelScene)
        if (skeletonHelper) {
          container.add(skeletonHelper)
        }
      }

      scene.add(container)
      activeRoot = container

      const targetForBounds = stats.meshCount > 0 ? modelScene : skeletonHelper || modelScene
      const normalizedBounds = normalizeModel(container, targetForBounds)
      if (normalizedBounds) {
        activeBounds = normalizedBounds
        applyCameraFit(normalizedBounds)
      } else {
        // Fallback framing for empty/point scenes
        const fallbackBounds = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1))
        activeBounds = fallbackBounds
        applyCameraFit(fallbackBounds)
      }

      if (isVrm && gltf.userData?.vrm) {
        activeVrm = gltf.userData.vrm as VRM
      }

      const animations = gltf.animations || []
      if (animations.length > 0) {
        activeMixer = new THREE.AnimationMixer(modelScene)
        const action = activeMixer.clipAction(animations[0])
        action.play()
        isPlaying = true
        btnPlay.textContent = "Pause"
        btnPlay.classList.remove("hidden")
        btnPlay.classList.add("active")
      } else {
        btnPlay.classList.add("hidden")
      }

      applyWireframe(false)

      const statParts: string[] = []
      const sizeText = formatBytes(request.size)
      if (sizeText) statParts.push(sizeText)
      if (stats.meshCount > 0) {
        statParts.push(`${stats.meshCount} mesh${stats.meshCount > 1 ? "es" : ""}`)
        statParts.push(`${stats.triangleCount.toLocaleString()} tris`)
      } else if (isVrma) {
        statParts.push("VRM Animation")
      }
      if (animations.length > 0) {
        statParts.push(`${animations.length} anim${animations.length > 1 ? "s" : ""}`)
      }
      fileStatsEl.textContent = statParts.join(" · ")

      if (missingExternalUrls.length > 0 && ext === "gltf") {
        showNotice("일부 외부 텍스처/리소스는 Quick Look 샌드박스 제한으로 생략되었습니다. 전체 보기는 'GLTF Viewer로 열기'를 사용해 주세요.")
      } else if (isVrma && stats.meshCount === 0) {
        showNotice("VRMA 애니메이션 파일입니다. 아바타에 적용하려면 'GLTF Viewer로 열기'를 사용해 주세요.")
      }

      toolbar.classList.remove("hidden")
      loadingOverlay.classList.add("hidden")
      renderer.render(scene, camera)
      notifyHost("ready")
    },
    undefined,
    (error) => {
      if (loadId !== activeLoadId) return
      const errText = error instanceof Error ? error.message : String(error)
      if (ext === "gltf" && (missingExternalUrls.length > 0 || errText.includes("403") || errText.includes("404") || errText.includes("fetch"))) {
        showError(
          "외부 리소스가 필요한 .gltf 파일",
          "이 .gltf 파일은 외부 .bin 또는 텍스처 파일을 참조합니다. macOS Quick Look 샌드박스에서는 단일 파일만 읽을 수 있으므로, 상단의 'GLTF Viewer로 열기' 버튼으로 전체 모델을 확인해 주세요."
        )
        return
      }
      showError("3D 모델을 미리볼 수 없습니다", errText || "지원되지 않거나 손상된 파일입니다.")
    }
  )
}

btnPlay.addEventListener("click", () => {
  if (!activeMixer) return
  isPlaying = !isPlaying
  btnPlay.textContent = isPlaying ? "Pause" : "Play"
  btnPlay.classList.toggle("active", isPlaying)
})

btnWireframe.addEventListener("click", () => {
  applyWireframe(!isWireframe)
})

btnGrid.addEventListener("click", () => {
  gridHelper.visible = !gridHelper.visible
  btnGrid.classList.toggle("active", gridHelper.visible)
})

btnReset.addEventListener("click", () => {
  if (activeBounds) {
    applyCameraFit(activeBounds)
  }
})

window.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const key = event.key.toLowerCase()
  if (key === "r" && activeBounds) {
    applyCameraFit(activeBounds)
  } else if (key === "w") {
    applyWireframe(!isWireframe)
  } else if (key === "g") {
    gridHelper.visible = !gridHelper.visible
    btnGrid.classList.toggle("active", gridHelper.visible)
  } else if (key === "p" && activeMixer) {
    isPlaying = !isPlaying
    btnPlay.textContent = isPlaying ? "Pause" : "Play"
    btnPlay.classList.toggle("active", isPlaying)
  }
})

window.addEventListener("resize", () => {
  const width = Math.max(viewport.clientWidth, 1)
  const height = Math.max(viewport.clientHeight, 1)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  renderer.setSize(width, height)
})

function animate() {
  requestAnimationFrame(animate)
  const delta = Math.min(clock.getDelta(), 0.1)
  if (activeMixer && isPlaying) {
    activeMixer.update(delta)
  }
  if (activeVrm) {
    activeVrm.update(delta)
  }
  controls.update()
  renderer.render(scene, camera)
}
animate()

window.__GLTF_QUICKLOOK__ = { loadModel }

// Auto-load when query parameters are provided by PreviewViewController
const params = new URLSearchParams(window.location.search)
const initialUrl = params.get("model")
if (initialUrl) {
  const sizeParam = params.get("size")
  loadModel({
    url: initialUrl,
    name: params.get("name") || "model",
    ext: params.get("ext") || "",
    size: sizeParam ? Number(sizeParam) : undefined,
  })
} else {
  loadingOverlay.classList.add("hidden")
}
