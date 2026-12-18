use crate::mpv_dyn;
use serde::Serialize;
use serde_json::Value;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const MPV_CACHE_DIR: &str = "velox-mpv";
const MPV_LIB_FILENAME: &str = "libmpv-2.dll";
const MPV_LATEST_API_URL: &str =
    "https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest";
const SEVEN_ZR_URL: &str = "https://www.7-zip.org/a/7zr.exe";
const ESTIMATED_MPV_7Z_BYTES: u64 = 32 * 1024 * 1024;

pub struct MpvInstallState {
    pub cancelled: Arc<AtomicBool>,
}

impl MpvInstallState {
    pub fn new() -> Self {
        Self {
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvDownloadProgressPayload {
    /// "checking" | "downloading" | "extracting" | "verifying" | "done" | "cancelled" | "error"
    pub status: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub progress: f64,
    pub message: Option<String>,
}

fn configure_cmd(_cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    _cmd.creation_flags(CREATE_NO_WINDOW);
}

fn emit_progress(
    app: &AppHandle,
    status: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    progress: f64,
    message: Option<String>,
) {
    let _ = app.emit(
        "velox://mpv-download-progress",
        MpvDownloadProgressPayload {
            status: status.to_string(),
            downloaded_bytes,
            total_bytes,
            progress: progress.clamp(0.0, 1.0),
            message,
        },
    );
}

fn cached_mpv_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("No se pudo acceder a la carpeta de datos local: {e}"))?;
    Ok(base.join(MPV_CACHE_DIR))
}

fn resolve_latest_mpv_asset() -> Result<(String, u64), String> {
    let mut cmd = Command::new("curl.exe");
    configure_cmd(&mut cmd);
    cmd.args([
        "-fsSL",
        "--retry",
        "2",
        "--connect-timeout",
        "15",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        "User-Agent: VeloxPlayer",
        MPV_LATEST_API_URL,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    let out = cmd
        .output()
        .map_err(|e| format!("No se pudo consultar la última versión de libmpv (curl.exe): {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "No se pudo obtener la información de lanzamiento de libmpv.".to_string()
        } else {
            format!("Error al consultar GitHub para libmpv: {err}")
        });
    }

    let json: Value = serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("Respuesta inválida al consultar libmpv: {e}"))?;
    let assets = json
        .get("assets")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "No se encontraron archivos en el lanzamiento de libmpv.".to_string())?;

    // Prefer standard `mpv-dev-x86_64-*.7z` (excluding `-v3-`) for universal x64 CPU compatibility.
    let asset = assets
        .iter()
        .find(|a| {
            let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
            name.starts_with("mpv-dev-x86_64-")
                && !name.contains("-v3-")
                && name.ends_with(".7z")
        })
        .or_else(|| {
            assets.iter().find(|a| {
                let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
                name.starts_with("mpv-dev-x86_64") && name.ends_with(".7z")
            })
        })
        .ok_or_else(|| {
            "No se encontró el paquete mpv-dev-x86_64 (.7z) en la última versión.".to_string()
        })?;

    let url = asset
        .get("browser_download_url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "URL de descarga de libmpv no disponible.".to_string())?
        .to_string();
    let size = asset
        .get("size")
        .and_then(|v| v.as_u64())
        .filter(|s| *s > 0)
        .unwrap_or(ESTIMATED_MPV_7Z_BYTES);

    Ok((url, size))
}

fn find_system_7z() -> Option<PathBuf> {
    let mut where_cmd = Command::new("where.exe");
    configure_cmd(&mut where_cmd);
    where_cmd
        .arg("7z")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Ok(out) = where_cmd.output()
        && out.status.success()
        && let Some(first_line) = String::from_utf8_lossy(&out.stdout).lines().next()
    {
        let p = PathBuf::from(first_line.trim());
        if p.is_file() {
            return Some(p);
        }
    }

    for candidate in [
        r"C:\Program Files\7-Zip\7z.exe",
        r"C:\Program Files (x86)\7-Zip\7z.exe",
    ] {
        let p = PathBuf::from(candidate);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn download_temp_7zr(temp_dir: &Path) -> Result<PathBuf, String> {
    let exe_path = temp_dir.join("7zr.exe");
    let mut cmd = Command::new("curl.exe");
    configure_cmd(&mut cmd);
    cmd.args([
        "-fSL",
        "--retry",
        "2",
        "--connect-timeout",
        "15",
        "--output",
        &exe_path.to_string_lossy(),
        SEVEN_ZR_URL,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::piped());

    let out = cmd
        .output()
        .map_err(|e| format!("No se pudo descargar el extractor 7zr.exe: {e}"))?;
    if !out.status.success() || !exe_path.is_file() {
        let _ = std::fs::remove_file(&exe_path);
        return Err("No se pudo obtener el extractor temporal para el archivo .7z de libmpv.".to_string());
    }
    Ok(exe_path)
}

fn find_extracted_dll(dir: &Path, depth: u8) -> Option<PathBuf> {
    if depth > 4 {
        return None;
    }
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.eq_ignore_ascii_case(MPV_LIB_FILENAME))
            {
                return Some(path);
            }
        } else if path.is_dir()
            && let Some(found) = find_extracted_dll(&path, depth + 1)
        {
            return Some(found);
        }
    }
    None
}

#[tauri::command]
pub fn mpv_cancel_download(state: State<'_, MpvInstallState>) {
    state.cancelled.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub async fn mpv_ensure_binary(
    app: AppHandle,
    state: State<'_, MpvInstallState>,
) -> Result<bool, String> {
    if mpv_dyn::is_dll_present(&app) {
        emit_progress(
            &app,
            "done",
            0,
            0,
            1.0,
            Some("Motor de video libmpv listo.".to_string()),
        );
        return Ok(true);
    }

    if !cfg!(target_os = "windows") {
        return Err(
            "La descarga automática de libmpv-2.dll solo está disponible en Windows x64."
                .to_string(),
        );
    }

    let cancel_flag = Arc::clone(&state.cancelled);
    cancel_flag.store(false, Ordering::Relaxed);
    let app_clone = app.clone();

    tauri::async_runtime::spawn_blocking(move || {
        emit_progress(
            &app_clone,
            "checking",
            0,
            0,
            0.02,
            Some("Buscando última versión de libmpv (4K60 D3D11)...".to_string()),
        );

        let (download_url, total_bytes) = match resolve_latest_mpv_asset() {
            Ok(v) => v,
            Err(e) => {
                emit_progress(&app_clone, "error", 0, 0, 0.0, Some(e.clone()));
                return Err(e);
            }
        };

        if cancel_flag.load(Ordering::Relaxed) {
            emit_progress(
                &app_clone,
                "cancelled",
                0,
                total_bytes,
                0.0,
                Some("Descarga cancelada.".to_string()),
            );
            return Err("Descarga cancelada por el usuario.".to_string());
        }

        let cache_dir = cached_mpv_dir(&app_clone)?;
        std::fs::create_dir_all(&cache_dir)
            .map_err(|e| format!("No se pudo crear la carpeta de caché de libmpv: {e}"))?;

        let temp_7z = cache_dir.join("mpv-dev.tmp.7z");
        let extract_dir = cache_dir.join("extract_tmp");
        let target_dll = cache_dir.join(MPV_LIB_FILENAME);
        let _ = std::fs::remove_file(&temp_7z);
        let _ = std::fs::remove_dir_all(&extract_dir);

        let mut curl = Command::new("curl.exe");
        configure_cmd(&mut curl);
        curl.args([
            "-fSL",
            "--retry",
            "2",
            "--connect-timeout",
            "15",
            "--output",
            &temp_7z.to_string_lossy(),
            &download_url,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

        let mut child = curl
            .spawn()
            .map_err(|e| format!("No se pudo iniciar la descarga de libmpv (curl.exe): {e}"))?;

        let stderr_pipe = child.stderr.take();
        let stderr_handle = stderr_pipe.map(|pipe| {
            std::thread::spawn(move || {
                let mut buf = String::new();
                let _ = std::io::Read::read_to_string(&mut BufReader::new(pipe), &mut buf);
                buf
            })
        });

        let mut last_reported = 0u64;
        let dl_ok = loop {
            if cancel_flag.load(Ordering::Relaxed) {
                let _ = child.kill();
                let _ = child.wait();
                let _ = std::fs::remove_file(&temp_7z);
                emit_progress(
                    &app_clone,
                    "cancelled",
                    last_reported,
                    total_bytes,
                    0.0,
                    Some("Descarga cancelada.".to_string()),
                );
                return Err("Descarga cancelada por el usuario.".to_string());
            }

            if let Ok(meta) = std::fs::metadata(&temp_7z) {
                let size = meta.len();
                if size != last_reported {
                    last_reported = size;
                    let ratio = if total_bytes > 0 {
                        (size as f64 / total_bytes as f64).clamp(0.0, 0.99)
                    } else {
                        0.0
                    };
                    emit_progress(
                        &app_clone,
                        "downloading",
                        size,
                        total_bytes,
                        0.05 + ratio * 0.70,
                        Some("Descargando motor de video libmpv...".to_string()),
                    );
                }
            }

            match child.try_wait() {
                Ok(Some(status)) => break status.success(),
                Ok(None) => std::thread::sleep(Duration::from_millis(200)),
                Err(_) => break false,
            }
        };

        let curl_err = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default()
            .trim()
            .to_string();

        if !dl_ok {
            let _ = std::fs::remove_file(&temp_7z);
            let msg = if curl_err.is_empty() {
                "No se pudo descargar el paquete de libmpv.".to_string()
            } else {
                format!("No se pudo descargar libmpv: {curl_err}")
            };
            emit_progress(&app_clone, "error", last_reported, total_bytes, 0.0, Some(msg.clone()));
            return Err(msg);
        }

        let final_bytes = last_reported.max(total_bytes);
        std::fs::create_dir_all(&extract_dir)
            .map_err(|e| format!("No se pudo preparar la extracción temporal: {e}"))?;

        let (extractor_exe, delete_extractor) = match find_system_7z() {
            Some(path) => (path, false),
            None => {
                emit_progress(
                    &app_clone,
                    "extracting",
                    final_bytes,
                    final_bytes,
                    0.78,
                    Some("Descargando extractor 7-Zip...".to_string()),
                );
                match download_temp_7zr(&extract_dir) {
                    Ok(path) => (path, true),
                    Err(e) => {
                        let _ = std::fs::remove_file(&temp_7z);
                        let _ = std::fs::remove_dir_all(&extract_dir);
                        emit_progress(&app_clone, "error", 0, 0, 0.0, Some(e.clone()));
                        return Err(e);
                    }
                }
            }
        };

        if cancel_flag.load(Ordering::Relaxed) {
            if delete_extractor {
                let _ = std::fs::remove_file(&extractor_exe);
            }
            let _ = std::fs::remove_file(&temp_7z);
            let _ = std::fs::remove_dir_all(&extract_dir);
            emit_progress(
                &app_clone,
                "cancelled",
                final_bytes,
                final_bytes,
                0.0,
                Some("Descarga cancelada.".to_string()),
            );
            return Err("Descarga cancelada por el usuario.".to_string());
        }

        emit_progress(
            &app_clone,
            "extracting",
            final_bytes,
            final_bytes,
            0.84,
            Some("Descomprimiendo libmpv-2.dll...".to_string()),
        );

        let mut ext = Command::new(&extractor_exe);
        configure_cmd(&mut ext);
        ext.args([
            "e",
            &temp_7z.to_string_lossy(),
            &format!("-o{}", extract_dir.to_string_lossy()),
            MPV_LIB_FILENAME,
            "-r",
            "-y",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

        let ext_result: Result<std::process::ExitStatus, String> = match ext.spawn() {
            Ok(mut ext_child) => {
                let ext_stderr_pipe = ext_child.stderr.take();
                let ext_stderr_handle = ext_stderr_pipe.map(|pipe| {
                    std::thread::spawn(move || {
                        let mut buf = String::new();
                        let _ = std::io::Read::read_to_string(&mut BufReader::new(pipe), &mut buf);
                        buf
                    })
                });

                let mut current_progress = 0.84_f64;
                let mut tick = 0u32;
                let status_res = loop {
                    if cancel_flag.load(Ordering::Relaxed) {
                        let _ = ext_child.kill();
                        let _ = ext_child.wait();
                        let _ = ext_stderr_handle.and_then(|h| h.join().ok());
                        if delete_extractor {
                            let _ = std::fs::remove_file(&extractor_exe);
                        }
                        let _ = std::fs::remove_file(&temp_7z);
                        let _ = std::fs::remove_dir_all(&extract_dir);
                        emit_progress(
                            &app_clone,
                            "cancelled",
                            final_bytes,
                            final_bytes,
                            0.0,
                            Some("Descarga cancelada.".to_string()),
                        );
                        return Err("Descarga cancelada por el usuario.".to_string());
                    }

                    match ext_child.try_wait() {
                        Ok(Some(status)) => {
                            let err = ext_stderr_handle
                                .and_then(|h| h.join().ok())
                                .unwrap_or_default()
                                .trim()
                                .to_string();
                            if status.success() {
                                break Ok(status);
                            }
                            break Err(if err.is_empty() {
                                "Error al descomprimir libmpv-2.dll.".to_string()
                            } else {
                                format!("Error al descomprimir libmpv-2.dll: {err}")
                            });
                        }
                        Ok(None) => {
                            std::thread::sleep(Duration::from_millis(250));
                            tick = tick.saturating_add(1);
                            let next_progress = (0.84 + (tick as f64 * 0.0025)).min(0.89);
                            if next_progress > current_progress + 0.002 {
                                current_progress = next_progress;
                                emit_progress(
                                    &app_clone,
                                    "extracting",
                                    final_bytes,
                                    final_bytes,
                                    current_progress,
                                    Some("Descomprimiendo libmpv-2.dll...".to_string()),
                                );
                            }
                        }
                        Err(e) => {
                            let _ = ext_stderr_handle.and_then(|h| h.join().ok());
                            break Err(format!("No se pudo esperar al extractor .7z: {e}"));
                        }
                    }
                };
                status_res
            }
            Err(e) => Err(format!("No se pudo ejecutar el extractor .7z: {e}")),
        };

        if delete_extractor {
            let _ = std::fs::remove_file(&extractor_exe);
        }
        let _ = std::fs::remove_file(&temp_7z);

        let extracted_dll = match ext_result {
            Ok(_) => find_extracted_dll(&extract_dir, 0),
            Err(msg) => {
                let _ = std::fs::remove_dir_all(&extract_dir);
                emit_progress(&app_clone, "error", 0, 0, 0.0, Some(msg.clone()));
                return Err(msg);
            }
        };

        let Some(found_dll) = extracted_dll else {
            let _ = std::fs::remove_dir_all(&extract_dir);
            let msg = "No se encontró libmpv-2.dll dentro del archivo descargado.".to_string();
            emit_progress(&app_clone, "error", 0, 0, 0.0, Some(msg.clone()));
            return Err(msg);
        };

        if target_dll.exists() {
            let _ = std::fs::remove_file(&target_dll);
        }
        std::fs::rename(&found_dll, &target_dll)
            .or_else(|_| std::fs::copy(&found_dll, &target_dll).map(|_| ()))
            .map_err(|e| {
                let _ = std::fs::remove_dir_all(&extract_dir);
                format!("No se pudo guardar libmpv-2.dll en caché: {e}")
            })?;
        let _ = std::fs::remove_dir_all(&extract_dir);

        emit_progress(
            &app_clone,
            "verifying",
            final_bytes,
            final_bytes,
            0.90,
            Some("Verificando libmpv-2.dll...".to_string()),
        );

        let valid = std::fs::metadata(&target_dll)
            .map(|m| m.is_file() && m.len() > 1024 * 1024)
            .unwrap_or(false);
        if !valid {
            let _ = std::fs::remove_file(&target_dll);
            let msg = "El archivo libmpv-2.dll descargado está incompleto o dañado.".to_string();
            emit_progress(&app_clone, "error", 0, 0, 0.0, Some(msg.clone()));
            return Err(msg);
        }

        emit_progress(
            &app_clone,
            "done",
            final_bytes,
            final_bytes,
            0.92,
            Some("Inicializando motor de video 4K60...".to_string()),
        );
        Ok(true)
    })
    .await
    .map_err(|e| format!("Error interno al descargar libmpv: {e}"))?
}
