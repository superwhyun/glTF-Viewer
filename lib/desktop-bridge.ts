export interface PreparedLocalModel {
  url: string
  fileName: string
  fileSize: number
  filePath: string
  modelData: any | null
}

export interface NativeDropHandlers {
  onEnter?: () => void
  onLeave?: () => void
  onDrop: (paths: string[], position?: { x: number; y: number }) => void
}

const SUPPORTED_EXTENSIONS = [".gltf", ".glb", ".vrm", ".vrma"]

export function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

export function isSupportedModelPath(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

export async function openModelFileDialog(
  title = "Open 3D Model"
): Promise<string | null> {
  if (!isTauriEnv()) return null

  const { open } = await import("@tauri-apps/plugin-dialog")
  const selected = await open({
    title,
    multiple: false,
    directory: false,
    filters: [
      {
        name: "3D Models & Animations",
        extensions: ["glb", "gltf", "vrm", "vrma"],
      },
    ],
  })

  if (typeof selected === "string") {
    return selected
  }
  return null
}

export async function prepareLocalModel(
  path: string
): Promise<PreparedLocalModel> {
  const { invoke } = await import("@tauri-apps/api/core")
  return invoke<PreparedLocalModel>("prepare_local_model", { path })
}

export async function takePendingOpenFiles(): Promise<string[]> {
  if (!isTauriEnv()) return []
  const { invoke } = await import("@tauri-apps/api/core")
  return invoke<string[]>("take_pending_open_files")
}

export async function listenOpenFiles(
  callback: (paths: string[]) => void
): Promise<() => void> {
  if (!isTauriEnv()) return () => {}
  const { listen } = await import("@tauri-apps/api/event")
  return listen<string[]>("open-files", (event) => {
    if (Array.isArray(event.payload) && event.payload.length > 0) {
      callback(event.payload)
    }
  })
}

export async function listenNativeFileDrop(
  handlers: NativeDropHandlers
): Promise<() => void> {
  if (!isTauriEnv()) return () => {}
  const { getCurrentWebview } = await import("@tauri-apps/api/webview")
  const webview = getCurrentWebview()

  return webview.onDragDropEvent((event) => {
    const payload = event.payload
    if (payload.type === "enter" || payload.type === "over") {
      handlers.onEnter?.()
    } else if (payload.type === "leave") {
      handlers.onLeave?.()
    } else if (payload.type === "drop") {
      handlers.onLeave?.()
      if (payload.paths && payload.paths.length > 0) {
        handlers.onDrop(payload.paths, payload.position)
      }
    }
  })
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriEnv()) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener")
      await openUrl(url)
      return
    } catch (error) {
      console.error("Failed to open external URL via Tauri opener:", error)
    }
  }
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer")
  }
}
