use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::http::{header, Method, Response, StatusCode};
use tauri::{Emitter, Manager, State};

const SUPPORTED_EXTENSIONS: [&str; 4] = ["gltf", "glb", "vrm", "vrma"];
const QUICKLOOK_EXTENSION_ID: &str = "com.gltfviewer.app.quicklook-preview";
const QUICKLOOK_APPEX_NAME: &str = "GLTFQuickLookPreview.appex";
const MAX_GLB_JSON_CHUNK_BYTES: usize = 64 * 1024 * 1024;
const GLB_MAGIC: u32 = 0x4654_6C67; // "glTF"
const GLB_JSON_CHUNK_TYPE: u32 = 0x4E4F_534A; // "JSON"

pub struct AppState {
    allowed_dirs: Mutex<HashSet<PathBuf>>,
    pending_files: Mutex<Vec<String>>,
    frontend_ready: AtomicBool,
    url_nonce: AtomicU64,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            allowed_dirs: Mutex::new(HashSet::new()),
            pending_files: Mutex::new(Vec::new()),
            frontend_ready: AtomicBool::new(false),
            url_nonce: AtomicU64::new(1),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedLocalModel {
    pub url: String,
    pub file_name: String,
    pub file_size: u64,
    pub file_path: String,
    pub model_data: Option<Value>,
}

pub fn is_supported_model_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| SUPPORTED_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn encode_model_url(canonical_path: &Path, cache_buster: Option<u128>) -> String {
    let mut encoded_segments = Vec::new();
    for component in canonical_path.components() {
        if let Component::Normal(segment) = component {
            let segment_str = segment.to_string_lossy();
            encoded_segments.push(urlencoding::encode(&segment_str).into_owned());
        }
    }
    let base = format!("model://localhost/{}", encoded_segments.join("/"));
    match cache_buster {
        Some(ts) => format!("{base}?t={ts}"),
        None => base,
    }
}

pub fn decode_model_request_path(uri_path: &str) -> Result<PathBuf, String> {
    let decoded = urlencoding::decode(uri_path)
        .map_err(|e| format!("Invalid URL encoding in model path: {e}"))?;
    let path_str = decoded.as_ref();
    if path_str.is_empty() {
        return Err("Empty model request path".to_string());
    }
    Ok(PathBuf::from(path_str))
}

pub fn is_path_within_allowed_dirs(canonical_path: &Path, allowed_dirs: &HashSet<PathBuf>) -> bool {
    allowed_dirs
        .iter()
        .any(|allowed_dir| canonical_path.starts_with(allowed_dir))
}

pub fn mime_type_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("gltf") => "model/gltf+json",
        Some("glb") | Some("vrm") | Some("vrma") => "model/gltf-binary",
        Some("bin") => "application/octet-stream",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ktx2") => "image/ktx2",
        Some("hdr") => "image/vnd.radiance",
        Some("svg") => "image/svg+xml",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

pub fn extract_glb_json_chunk_from_reader<R: Read + Seek>(reader: &mut R) -> Option<Value> {
    let mut header = [0u8; 20];
    if reader.read_exact(&mut header).is_err() {
        return None;
    }

    let magic = u32::from_le_bytes(header[0..4].try_into().ok()?);
    let version = u32::from_le_bytes(header[4..8].try_into().ok()?);
    if magic != GLB_MAGIC {
        return None;
    }

    let chunk_length = u32::from_le_bytes(header[12..16].try_into().ok()?) as usize;
    let chunk_type = u32::from_le_bytes(header[16..20].try_into().ok()?);

    if chunk_type == GLB_JSON_CHUNK_TYPE && chunk_length > 0 && chunk_length <= MAX_GLB_JSON_CHUNK_BYTES {
        let mut json_buf = vec![0u8; chunk_length];
        if reader.read_exact(&mut json_buf).is_ok() {
            if let Ok(parsed) = serde_json::from_slice::<Value>(&json_buf) {
                return Some(parsed);
            }
        }
    }

    let _ = reader.seek(SeekFrom::Start(0));
    Some(serde_json::json!({
        "asset": {
            "version": version.to_string()
        }
    }))
}

fn extract_model_metadata(path: &Path) -> Option<Value> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())?;

    match ext.as_str() {
        "glb" | "vrm" => {
            let mut file = File::open(path).ok()?;
            extract_glb_json_chunk_from_reader(&mut file)
        }
        "gltf" => {
            let content = std::fs::read_to_string(path).ok()?;
            serde_json::from_str::<Value>(&content).ok()
        }
        _ => None,
    }
}

fn approve_parent_dir(state: &AppState, canonical_file: &Path) -> Result<(), String> {
    let parent = canonical_file
        .parent()
        .ok_or_else(|| "Model file has no parent directory".to_string())?;
    let mut dirs = state
        .allowed_dirs
        .lock()
        .map_err(|_| "Failed to lock allowed_dirs state".to_string())?;
    dirs.insert(parent.to_path_buf());
    Ok(())
}

#[tauri::command]
fn prepare_local_model(path: String, state: State<'_, AppState>) -> Result<PreparedLocalModel, String> {
    let raw_path = PathBuf::from(&path);
    let canonical_path = std::fs::canonicalize(&raw_path)
        .map_err(|e| format!("Failed to resolve model path '{path}': {e}"))?;

    if !canonical_path.is_file() {
        return Err(format!("Path is not a file: {}", canonical_path.display()));
    }

    if !is_supported_model_file(&canonical_path) {
        return Err(format!(
            "Unsupported model format: {}",
            canonical_path.display()
        ));
    }

    approve_parent_dir(&state, &canonical_path)?;

    let metadata = std::fs::metadata(&canonical_path)
        .map_err(|e| format!("Failed to inspect file metadata: {e}"))?;
    let file_size = metadata.len();
    let file_name = canonical_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "model".to_string());
    let model_data = extract_model_metadata(&canonical_path);

    let nonce = state.url_nonce.fetch_add(1, Ordering::SeqCst) as u128;
    let url = encode_model_url(&canonical_path, Some(nonce));

    Ok(PreparedLocalModel {
        url,
        file_name,
        file_size,
        file_path: canonical_path.to_string_lossy().into_owned(),
        model_data,
    })
}

#[tauri::command]
fn take_pending_open_files(state: State<'_, AppState>) -> Vec<String> {
    state.frontend_ready.store(true, Ordering::SeqCst);
    match state.pending_files.lock() {
        Ok(mut queue) => std::mem::take(&mut *queue),
        Err(_) => Vec::new(),
    }
}

fn dispatch_opened_paths(app_handle: &tauri::AppHandle, paths: Vec<PathBuf>) {
    let valid_paths: Vec<String> = paths
        .into_iter()
        .filter_map(|p| std::fs::canonicalize(p).ok())
        .filter(|p| p.is_file() && is_supported_model_file(p))
        .map(|p| {
            let state = app_handle.state::<AppState>();
            let _ = approve_parent_dir(&state, &p);
            p.to_string_lossy().into_owned()
        })
        .collect();

    if valid_paths.is_empty() {
        return;
    }

    let state = app_handle.state::<AppState>();
    if state.frontend_ready.load(Ordering::SeqCst) {
        let _ = app_handle.emit("open-files", &valid_paths);
    } else if let Ok(mut queue) = state.pending_files.lock() {
        for path in valid_paths {
            if !queue.contains(&path) {
                queue.push(path);
            }
        }
    }

    if let Some(window) = app_handle.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn build_error_response(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn resolve_embedded_quicklook_appex(exe_path: &Path) -> Option<PathBuf> {
    let macos_dir = exe_path.parent()?;
    if macos_dir.file_name().and_then(|n| n.to_str()) != Some("MacOS") {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name().and_then(|n| n.to_str()) != Some("Contents") {
        return None;
    }
    Some(contents_dir.join("PlugIns").join(QUICKLOOK_APPEX_NAME))
}

pub fn is_quicklook_registered_and_enabled(pluginkit_output: &str, appex_path: &Path) -> bool {
    let expected_path = appex_path.to_string_lossy();
    pluginkit_output.lines().any(|line| {
        let trimmed = line.trim_start();
        trimmed.starts_with('+')
            && trimmed.contains(QUICKLOOK_EXTENSION_ID)
            && trimmed.contains(expected_path.as_ref())
    })
}

#[cfg(target_os = "macos")]
fn register_quicklook_extension_if_needed() {
    use std::process::Command;

    let Ok(exe_path) = std::env::current_exe() else {
        return;
    };
    let resolved_exe = std::fs::canonicalize(&exe_path).unwrap_or(exe_path);
    let Some(appex_path) = resolve_embedded_quicklook_appex(&resolved_exe) else {
        return;
    };
    if !appex_path.is_dir() {
        return;
    }
    let canonical_appex = std::fs::canonicalize(&appex_path).unwrap_or(appex_path);

    if let Ok(output) = Command::new("/usr/bin/pluginkit")
        .args(["-m", "-v", "-i", QUICKLOOK_EXTENSION_ID])
        .output()
    {
        let stdout = String::from_utf8_lossy(&output.stdout);
        if is_quicklook_registered_and_enabled(&stdout, &canonical_appex) {
            return;
        }
    }

    let _ = Command::new("/usr/bin/pluginkit")
        .arg("-a")
        .arg(&canonical_appex)
        .output();
    let _ = Command::new("/usr/bin/pluginkit")
        .args(["-e", "use", "-i", QUICKLOOK_EXTENSION_ID])
        .output();
    let _ = Command::new("/usr/bin/qlmanage").arg("-r").output();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(AppState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_uri_scheme_protocol("model", |ctx, request| {
            if request.method() == Method::OPTIONS {
                return Response::builder()
                    .status(StatusCode::NO_CONTENT)
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
                    .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
                    .body(Vec::new())
                    .unwrap_or_else(|_| Response::new(Vec::new()));
            }

            let decoded_path = match decode_model_request_path(request.uri().path()) {
                Ok(path) => path,
                Err(err) => return build_error_response(StatusCode::BAD_REQUEST, &err),
            };

            let canonical_path = match std::fs::canonicalize(&decoded_path) {
                Ok(path) => path,
                Err(_) => return build_error_response(StatusCode::NOT_FOUND, "Model resource not found"),
            };

            let is_allowed = {
                let state = ctx.app_handle().state::<AppState>();
                let allowed = match state.allowed_dirs.lock() {
                    Ok(dirs) => is_path_within_allowed_dirs(&canonical_path, &dirs),
                    Err(_) => false,
                };
                allowed
            };

            if !is_allowed || !canonical_path.is_file() {
                return build_error_response(StatusCode::FORBIDDEN, "Access denied to requested path");
            }

            let bytes = match std::fs::read(&canonical_path) {
                Ok(data) => data,
                Err(_) => {
                    return build_error_response(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Failed to read model resource",
                    )
                }
            };

            let mime = mime_type_for_path(&canonical_path);
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(header::CACHE_CONTROL, "no-cache")
                .body(bytes)
                .unwrap_or_else(|_| Response::new(Vec::new()))
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            std::thread::spawn(register_quicklook_extension_if_needed);

            // Support opening a model passed via CLI args (e.g. `open -a "GLTF Viewer" model.glb`)
            let cli_paths: Vec<PathBuf> = std::env::args_os()
                .skip(1)
                .map(PathBuf::from)
                .filter(|p| p.exists() && is_supported_model_file(p))
                .collect();
            if !cli_paths.is_empty() {
                dispatch_opened_paths(app.handle(), cli_paths);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            prepare_local_model,
            take_pending_open_files
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = event {
            let paths: Vec<PathBuf> = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .collect();
            if !paths.is_empty() {
                dispatch_opened_paths(app_handle, paths);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn encodes_and_decodes_unicode_and_spaces() {
        let path = Path::new("/Users/tester/3D 모델/My Robot/scene.gltf");
        let url = encode_model_url(path, None);
        assert_eq!(
            url,
            "model://localhost/Users/tester/3D%20%EB%AA%A8%EB%8D%B8/My%20Robot/scene.gltf"
        );

        let uri_path = url.trim_start_matches("model://localhost");
        let decoded = decode_model_request_path(uri_path).unwrap();
        assert_eq!(decoded, path);
    }

    #[test]
    fn blocks_path_outside_allowed_directories() {
        let mut allowed = HashSet::new();
        allowed.insert(PathBuf::from("/Users/tester/models/robot"));

        assert!(is_path_within_allowed_dirs(
            Path::new("/Users/tester/models/robot/scene.gltf"),
            &allowed
        ));
        assert!(is_path_within_allowed_dirs(
            Path::new("/Users/tester/models/robot/textures/albedo.png"),
            &allowed
        ));
        assert!(!is_path_within_allowed_dirs(
            Path::new("/Users/tester/models/other/secret.bin"),
            &allowed
        ));
        assert!(!is_path_within_allowed_dirs(
            Path::new("/etc/passwd"),
            &allowed
        ));
    }

    #[test]
    fn extracts_glb_json_chunk() {
        let json_payload = br#"{"asset":{"version":"2.0"},"nodes":[{"name":"Root"}]}"#;
        let mut glb = Vec::new();
        glb.extend_from_slice(&GLB_MAGIC.to_le_bytes());
        glb.extend_from_slice(&2u32.to_le_bytes());
        glb.extend_from_slice(&((20 + json_payload.len()) as u32).to_le_bytes());
        glb.extend_from_slice(&(json_payload.len() as u32).to_le_bytes());
        glb.extend_from_slice(&GLB_JSON_CHUNK_TYPE.to_le_bytes());
        glb.extend_from_slice(json_payload);

        let mut cursor = Cursor::new(glb);
        let parsed = extract_glb_json_chunk_from_reader(&mut cursor).expect("should parse GLB");
        assert_eq!(parsed["asset"]["version"], "2.0");
        assert_eq!(parsed["nodes"][0]["name"], "Root");
    }

    #[test]
    fn rejects_invalid_glb_magic() {
        let mut cursor = Cursor::new(b"NOT_A_GLB_FILE_HEADER_BYTES".to_vec());
        assert!(extract_glb_json_chunk_from_reader(&mut cursor).is_none());
    }

    #[test]
    fn validates_supported_extensions_case_insensitively() {
        assert!(is_supported_model_file(Path::new("avatar.VRM")));
        assert!(is_supported_model_file(Path::new("dance.vrma")));
        assert!(is_supported_model_file(Path::new("scene.gltf")));
        assert!(is_supported_model_file(Path::new("mesh.glb")));
        assert!(!is_supported_model_file(Path::new("texture.png")));
        assert!(!is_supported_model_file(Path::new("README.md")));
    }

    #[test]
    fn resolves_embedded_quicklook_appex_path() {
        let exe = Path::new("/Applications/GLTF Viewer.app/Contents/MacOS/gltf-viewer");
        assert_eq!(
            resolve_embedded_quicklook_appex(exe),
            Some(PathBuf::from(
                "/Applications/GLTF Viewer.app/Contents/PlugIns/GLTFQuickLookPreview.appex"
            ))
        );

        let dev_exe = Path::new("/Users/tester/repo/src-tauri/target/debug/gltf-viewer");
        assert_eq!(resolve_embedded_quicklook_appex(dev_exe), None);
    }

    #[test]
    fn detects_enabled_quicklook_registration_for_current_bundle() {
        let appex = Path::new(
            "/Applications/GLTF Viewer.app/Contents/PlugIns/GLTFQuickLookPreview.appex",
        );
        let enabled_output = "+    com.gltfviewer.app.quicklook-preview(0.2.0)\tUUID\t2026-12-28\t/Applications/GLTF Viewer.app/Contents/PlugIns/GLTFQuickLookPreview.appex\n";
        let disabled_output = "-    com.gltfviewer.app.quicklook-preview(0.2.0)\tUUID\t2026-12-28\t/Applications/GLTF Viewer.app/Contents/PlugIns/GLTFQuickLookPreview.appex\n";
        let other_path_output = "+    com.gltfviewer.app.quicklook-preview(0.2.0)\tUUID\t2026-12-28\t/Users/tester/Downloads/GLTF Viewer.app/Contents/PlugIns/GLTFQuickLookPreview.appex\n";

        assert!(is_quicklook_registered_and_enabled(enabled_output, appex));
        assert!(!is_quicklook_registered_and_enabled(disabled_output, appex));
        assert!(!is_quicklook_registered_and_enabled(other_path_output, appex));
    }
}
