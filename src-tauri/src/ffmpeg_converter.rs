use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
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

const REQUIRED_ENCODERS: &[&str] = &["libmp3lame", "libx264", "aac", "pcm_s16le"];
const FFMPEG_CACHE_DIR: &str = "velox-ffmpeg";
const FFMPEG_WINDOWS_ESSENTIALS_URL: &str =
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
const FFMPEG_WINDOWS_FULL_URL: &str =
    "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip";
const ESTIMATED_ESSENTIALS_ZIP_BYTES: u64 = 113 * 1024 * 1024;
const ESTIMATED_FULL_ZIP_BYTES: u64 = 165 * 1024 * 1024;

pub struct FfmpegState {
    pub cancelled: Arc<AtomicBool>,
}

impl FfmpegState {
    pub fn new() -> Self {
        Self {
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegSourceStatus {
    /// "system" | "cached" | "missing"
    pub kind: String,
    pub path: Option<String>,
    pub version: Option<String>,
    pub has_required_encoders: bool,
    pub missing_encoders: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegDownloadProgressPayload {
    /// "checking" | "downloading" | "extracting" | "verifying" | "done" | "cancelled" | "error"
    pub status: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub progress: f64,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegJobRequest {
    pub input_path: String,
    pub file_name: String,
    pub output_filename: String,
    pub target_format: String,
    /// Codec/filter args between `-i <input>` and `<output>`
    pub codec_args: Vec<String>,
    /// Optional known duration in seconds (parsed client-side from `ffmpeg -i`).
    pub duration_secs: Option<f64>,
    /// Optional cover extraction args (used for WAV when user asks to save cover alongside).
    pub cover_output_filename: Option<String>,
    pub cover_stream_index: Option<u32>,
    pub cover_codec: Option<String>,
    /// Optional additional input args inserted immediately after `-i <input_path>`.
    #[serde(default)]
    pub extra_input_args: Vec<String>,
    /// When set, extract a video frame at this seek offset (seconds) to a temp JPEG and attach as input 1.
    #[serde(default)]
    pub extract_video_frame_seek_secs: Option<f64>,
    /// Optional frame position percent (0..=99) used to recompute seek offset if duration was resolved natively.
    #[serde(default)]
    pub extract_video_frame_percent: Option<f64>,
    /// Fallback codec args used if video frame extraction fails so audio conversion still succeeds.
    #[serde(default)]
    pub fallback_codec_args: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegProgressPayload {
    pub job_index: usize,
    pub total_jobs: usize,
    pub file_name: String,
    pub target_format: String,
    pub progress: f64,
    pub status: String,
    pub output_path: Option<String>,
    pub error: Option<String>,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegBatchResult {
    pub completed: usize,
    pub failed: Vec<String>,
    pub warnings: Vec<String>,
    pub cancelled: bool,
    pub output_paths: Vec<String>,
    pub engine_used: String,
}

fn configure_cmd(_cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    _cmd.creation_flags(CREATE_NO_WINDOW);
}

fn ffmpeg_exe_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    }
}

fn cached_ffmpeg_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("No se pudo acceder a la carpeta de datos local: {e}"))?;
    Ok(base.join(FFMPEG_CACHE_DIR))
}

fn cached_ffmpeg_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = cached_ffmpeg_dir(app).ok()?;
    let candidate = dir.join(ffmpeg_exe_name());
    if candidate.is_file() {
        Some(candidate)
    } else {
        None
    }
}

fn probe_ffmpeg_binary(bin: &Path) -> Option<(String, Vec<String>)> {
    let mut ver_cmd = Command::new(bin);
    configure_cmd(&mut ver_cmd);
    ver_cmd
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let ver_out = ver_cmd.output().ok()?;
    if !ver_out.status.success() {
        return None;
    }
    let version = String::from_utf8_lossy(&ver_out.stdout)
        .lines()
        .next()
        .unwrap_or("ffmpeg")
        .trim()
        .to_string();

    let mut enc_cmd = Command::new(bin);
    configure_cmd(&mut enc_cmd);
    enc_cmd
        .args(["-hide_banner", "-encoders"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let enc_out = enc_cmd.output().ok()?;
    let encoders_text = String::from_utf8_lossy(&enc_out.stdout);
    let mut missing = Vec::new();
    for required in REQUIRED_ENCODERS {
        if !encoders_text.contains(required) {
            missing.push((*required).to_string());
        }
    }

    Some((version, missing))
}

fn resolve_status_internal(app: &AppHandle) -> FfmpegSourceStatus {
    // 1. Prefer system FFmpeg on PATH if it satisfies all required encoders.
    let system_bin = Path::new("ffmpeg");
    if let Some((version, missing)) = probe_ffmpeg_binary(system_bin)
        && missing.is_empty()
    {
        return FfmpegSourceStatus {
            kind: "system".to_string(),
            path: Some("ffmpeg".to_string()),
            version: Some(version),
            has_required_encoders: true,
            missing_encoders: Vec::new(),
        };
    }

    // 2. Check cached minimal prebuilt FFmpeg in app_local_data_dir.
    if let Some(cached) = cached_ffmpeg_path(app)
        && let Some((version, missing)) = probe_ffmpeg_binary(&cached)
        && missing.is_empty()
    {
        return FfmpegSourceStatus {
            kind: "cached".to_string(),
            path: Some(cached.to_string_lossy().to_string()),
            version: Some(version),
            has_required_encoders: true,
            missing_encoders: Vec::new(),
        };
    }

    // If system FFmpeg exists but misses encoders, still surface that info.
    if let Some((version, missing)) = probe_ffmpeg_binary(system_bin) {
        return FfmpegSourceStatus {
            kind: "missing".to_string(),
            path: Some("ffmpeg".to_string()),
            version: Some(version),
            has_required_encoders: false,
            missing_encoders: missing,
        };
    }

    FfmpegSourceStatus {
        kind: "missing".to_string(),
        path: None,
        version: None,
        has_required_encoders: false,
        missing_encoders: REQUIRED_ENCODERS.iter().map(|s| (*s).to_string()).collect(),
    }
}

fn resolve_active_binary(app: &AppHandle) -> Option<(PathBuf, String)> {
    let status = resolve_status_internal(app);
    if !status.has_required_encoders {
        return None;
    }
    let path_str = status.path?;
    Some((PathBuf::from(path_str), status.kind))
}

fn parse_duration_from_stderr(stderr: &str) -> Option<f64> {
    let idx = stderr.find("Duration:")?;
    let rest = stderr[idx + 9..].trim_start();
    let token = rest.split(',').next()?.trim();
    let parts: Vec<&str> = token.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let hours = parts[0].parse::<f64>().ok()?;
    let mins = parts[1].parse::<f64>().ok()?;
    let secs = parts[2].parse::<f64>().ok()?;
    let total = hours * 3600.0 + mins * 60.0 + secs;
    if total.is_finite() && total > 0.0 {
        Some(total)
    } else {
        None
    }
}

fn probe_stderr_with_ffmpeg(bin: &Path, input_path: &str) -> Result<String, String> {
    let mut cmd = Command::new(bin);
    configure_cmd(&mut cmd);
    cmd.args(["-hide_banner", "-nostdin", "-i", input_path])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let output = cmd
        .output()
        .map_err(|e| format!("No se pudo ejecutar FFmpeg para inspeccionar el archivo: {e}"))?;
    Ok(String::from_utf8_lossy(&output.stderr).to_string())
}

fn resolve_unique_output_path(output_dir: &Path, desired_name: &str, input_path: &Path) -> PathBuf {
    let candidate = output_dir.join(desired_name);
    if !candidate.exists() && candidate != input_path {
        return candidate;
    }

    let path_obj = Path::new(desired_name);
    let stem = path_obj
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("archivo");
    let ext = path_obj.extension().and_then(|s| s.to_str()).unwrap_or("");

    for idx in 1..1000 {
        let numbered = if ext.is_empty() {
            format!("{stem}_{idx}")
        } else {
            format!("{stem}_{idx}.{ext}")
        };
        let next = output_dir.join(numbered);
        if !next.exists() && next != input_path {
            return next;
        }
    }

    candidate
}

fn fetch_remote_content_length(url: &str) -> Option<u64> {
    let mut cmd = Command::new(if cfg!(target_os = "windows") {
        "curl.exe"
    } else {
        "curl"
    });
    configure_cmd(&mut cmd);
    cmd.args(["-sSLI", "--max-time", "10", url])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let output = cmd.output().ok()?;
    let headers = String::from_utf8_lossy(&output.stdout);
    let mut found: Option<u64> = None;
    for line in headers.lines() {
        let lower = line.to_ascii_lowercase();
        if let Some(val) = lower.strip_prefix("content-length:")
            && let Ok(n) = val.trim().parse::<u64>()
            && n > 0
        {
            found = Some(n);
        }
    }
    found
}

fn find_extracted_ffmpeg_exe(dir: &Path, target_name: &str, depth: usize) -> Option<PathBuf> {
    if depth > 4 {
        return None;
    }
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file()
            && path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.eq_ignore_ascii_case(target_name))
        {
            return Some(path);
        }
        if path.is_dir()
            && let Some(found) = find_extracted_ffmpeg_exe(&path, target_name, depth + 1)
        {
            return Some(found);
        }
    }
    None
}

fn emit_download_progress(
    app: &AppHandle,
    status: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    progress: f64,
    message: Option<String>,
) {
    let _ = app.emit(
        "velox://ffmpeg-download-progress",
        FfmpegDownloadProgressPayload {
            status: status.to_string(),
            downloaded_bytes,
            total_bytes,
            progress: progress.clamp(0.0, 1.0),
            message,
        },
    );
}

#[tauri::command]
pub fn ffmpeg_is_available(app: AppHandle) -> bool {
    resolve_active_binary(&app).is_some()
}

#[tauri::command]
pub fn ffmpeg_get_status(app: AppHandle) -> FfmpegSourceStatus {
    resolve_status_internal(&app)
}

#[tauri::command]
pub fn ffmpeg_probe(app: AppHandle, input_path: String) -> Result<String, String> {
    let (bin, _kind) = resolve_active_binary(&app)
        .ok_or_else(|| "FFmpeg no está disponible todavía.".to_string())?;
    probe_stderr_with_ffmpeg(&bin, &input_path)
}

#[tauri::command]
pub fn ffmpeg_cancel(state: State<'_, FfmpegState>) {
    state.cancelled.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub async fn ffmpeg_ensure_binary(
    app: AppHandle,
    state: State<'_, FfmpegState>,
    variant: Option<String>,
) -> Result<FfmpegSourceStatus, String> {
    let current = resolve_status_internal(&app);
    if current.has_required_encoders {
        return Ok(current);
    }

    if !cfg!(target_os = "windows") {
        return Err(
            "La descarga automática del binario está disponible para Windows. Instala ffmpeg en tu sistema."
                .to_string(),
        );
    }

    let is_full = matches!(variant.as_deref(), Some("full"));
    let (download_url, estimated_bytes, label) = if is_full {
        (
            FFMPEG_WINDOWS_FULL_URL,
            ESTIMATED_FULL_ZIP_BYTES,
            "FFmpeg completo",
        )
    } else {
        (
            FFMPEG_WINDOWS_ESSENTIALS_URL,
            ESTIMATED_ESSENTIALS_ZIP_BYTES,
            "FFmpeg precompilado (mínimo)",
        )
    };

    let cancel_flag = Arc::clone(&state.cancelled);
    cancel_flag.store(false, Ordering::Relaxed);

    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        emit_download_progress(
            &app_clone,
            "checking",
            0,
            0,
            0.0,
            Some(format!("Preparando descarga de {label}...")),
        );

        let cache_dir = cached_ffmpeg_dir(&app_clone)?;
        std::fs::create_dir_all(&cache_dir)
            .map_err(|e| format!("No se pudo crear la carpeta de caché de FFmpeg: {e}"))?;

        let temp_zip = cache_dir.join("ffmpeg-download.tmp.zip");
        let extract_dir = cache_dir.join("extract_tmp");
        let target_exe = cache_dir.join(ffmpeg_exe_name());

        let _ = std::fs::remove_file(&temp_zip);
        let _ = std::fs::remove_dir_all(&extract_dir);

        let total_bytes = fetch_remote_content_length(download_url).unwrap_or(estimated_bytes);

        let mut curl = Command::new("curl.exe");
        configure_cmd(&mut curl);
        curl.args([
            "-fSL",
            "--retry",
            "2",
            "--connect-timeout",
            "15",
            "--output",
            &temp_zip.to_string_lossy(),
            download_url,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

        let mut child = curl
            .spawn()
            .map_err(|e| format!("No se pudo iniciar la descarga de FFmpeg (curl.exe): {e}"))?;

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
                let _ = std::fs::remove_file(&temp_zip);
                emit_download_progress(
                    &app_clone,
                    "cancelled",
                    last_reported,
                    total_bytes,
                    0.0,
                    Some("Descarga cancelada.".to_string()),
                );
                return Err("Descarga cancelada por el usuario.".to_string());
            }

            if let Ok(meta) = std::fs::metadata(&temp_zip) {
                let size = meta.len();
                if size != last_reported {
                    last_reported = size;
                    let ratio = if total_bytes > 0 {
                        (size as f64 / total_bytes as f64).clamp(0.0, 0.99)
                    } else {
                        0.0
                    };
                    emit_download_progress(
                        &app_clone,
                        "downloading",
                        size,
                        total_bytes,
                        ratio * 0.85,
                        Some(format!("Descargando {label}...")),
                    );
                }
            }

            match child.try_wait() {
                Ok(Some(status)) => break status.success(),
                Ok(None) => std::thread::sleep(Duration::from_millis(220)),
                Err(_) => break false,
            }
        };

        let curl_err = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default()
            .trim()
            .to_string();

        if !dl_ok {
            let _ = std::fs::remove_file(&temp_zip);
            let msg = if curl_err.is_empty() {
                format!("No se pudo descargar {label}.")
            } else {
                format!("No se pudo descargar {label}: {curl_err}")
            };
            emit_download_progress(&app_clone, "error", last_reported, total_bytes, 0.0, Some(msg.clone()));
            return Err(msg);
        }

        if cancel_flag.load(Ordering::Relaxed) {
            let _ = std::fs::remove_file(&temp_zip);
            return Err("Descarga cancelada por el usuario.".to_string());
        }

        emit_download_progress(
            &app_clone,
            "extracting",
            last_reported,
            last_reported.max(total_bytes),
            0.9,
            Some("Extrayendo ffmpeg.exe...".to_string()),
        );

        std::fs::create_dir_all(&extract_dir)
            .map_err(|e| format!("No se pudo preparar la extracción temporal: {e}"))?;

        let mut tar = Command::new("tar.exe");
        configure_cmd(&mut tar);
        tar.args([
            "-xf",
            &temp_zip.to_string_lossy(),
            "-C",
            &extract_dir.to_string_lossy(),
            "*/bin/ffmpeg.exe",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

        let mut extracted = tar
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|_| find_extracted_ffmpeg_exe(&extract_dir, ffmpeg_exe_name(), 0));

        // Fallback extraction without wildcard if Windows bsdtar treats pattern strictly.
        if extracted.is_none() {
            let mut tar_full = Command::new("tar.exe");
            configure_cmd(&mut tar_full);
            tar_full
                .args([
                    "-xf",
                    &temp_zip.to_string_lossy(),
                    "-C",
                    &extract_dir.to_string_lossy(),
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let _ = tar_full.output();
            extracted = find_extracted_ffmpeg_exe(&extract_dir, ffmpeg_exe_name(), 0);
        }

        let _ = std::fs::remove_file(&temp_zip);

        let found_exe = match extracted {
            Some(p) => p,
            None => {
                let _ = std::fs::remove_dir_all(&extract_dir);
                let msg = "No se encontró ffmpeg.exe dentro del archivo descargado.".to_string();
                emit_download_progress(&app_clone, "error", 0, 0, 0.0, Some(msg.clone()));
                return Err(msg);
            }
        };

        if target_exe.exists() {
            let _ = std::fs::remove_file(&target_exe);
        }
        std::fs::rename(&found_exe, &target_exe)
            .or_else(|_| std::fs::copy(&found_exe, &target_exe).map(|_| ()))
            .map_err(|e| {
                let _ = std::fs::remove_dir_all(&extract_dir);
                format!("No se pudo guardar ffmpeg.exe en caché: {e}")
            })?;
        let _ = std::fs::remove_dir_all(&extract_dir);

        emit_download_progress(
            &app_clone,
            "verifying",
            last_reported,
            last_reported,
            0.96,
            Some("Verificando códecs de FFmpeg...".to_string()),
        );

        let Some((version, missing)) = probe_ffmpeg_binary(&target_exe) else {
            let _ = std::fs::remove_file(&target_exe);
            let msg = "El binario descargado de FFmpeg no se pudo ejecutar.".to_string();
            emit_download_progress(&app_clone, "error", 0, 0, 0.0, Some(msg.clone()));
            return Err(msg);
        };

        if !missing.is_empty() {
            let _ = std::fs::remove_file(&target_exe);
            let msg = format!(
                "Al binario descargado le faltan códecs necesarios: {}",
                missing.join(", ")
            );
            emit_download_progress(&app_clone, "error", 0, 0, 0.0, Some(msg.clone()));
            return Err(msg);
        }

        emit_download_progress(
            &app_clone,
            "done",
            last_reported,
            last_reported,
            1.0,
            Some("FFmpeg mínimo listo.".to_string()),
        );

        Ok(FfmpegSourceStatus {
            kind: "cached".to_string(),
            path: Some(target_exe.to_string_lossy().to_string()),
            version: Some(version),
            has_required_encoders: true,
            missing_encoders: Vec::new(),
        })
    })
    .await
    .map_err(|e| format!("Error interno al descargar FFmpeg: {e}"))?
}

fn extract_cover_to_sidecar(
    ffmpeg_bin: &Path,
    input_path: &str,
    cover_output_path: &Path,
    stream_index: u32,
    cover_codec: Option<&str>,
) -> Result<(), String> {
    let mut cmd = Command::new(ffmpeg_bin);
    configure_cmd(&mut cmd);
    cmd.args([
        "-y",
        "-nostdin",
        "-loglevel",
        "error",
        "-i",
        input_path,
        "-map",
        &format!("0:{stream_index}"),
        "-frames:v",
        "1",
    ]);
    let codec = cover_codec.unwrap_or("").to_ascii_lowercase();
    if codec == "mjpeg" || codec == "png" {
        cmd.args(["-c:v", "copy"]);
    } else {
        cmd.args(["-c:v", "mjpeg", "-q:v", "2"]);
    }
    cmd.arg(cover_output_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let output = cmd
        .output()
        .map_err(|e| format!("No se pudo extraer la carátula: {e}"))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "No se pudo extraer la carátula aparte.".to_string()
        } else {
            err
        });
    }
    Ok(())
}

fn extract_video_frame_to_jpeg(
    ffmpeg_bin: &Path,
    input_path: &str,
    output_path: &Path,
    seek_secs: f64,
) -> Result<(), String> {
    let run_extract = |seek: f64| -> Result<(), String> {
        let mut cmd = Command::new(ffmpeg_bin);
        configure_cmd(&mut cmd);
        cmd.args(["-y", "-nostdin", "-loglevel", "error"]);
        if seek.is_finite() && seek > 0.0 {
            cmd.args(["-ss", &format!("{seek:.2}")]);
        }
        cmd.args([
            "-i",
            input_path,
            "-map",
            "0:V:0",
            "-frames:v",
            "1",
            "-c:v",
            "mjpeg",
            "-q:v",
            "2",
        ]);
        cmd.arg(output_path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());

        let output = cmd
            .output()
            .map_err(|e| format!("No se pudo extraer el fotograma de portada: {e}"))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if err.is_empty() {
                "No se pudo extraer el fotograma de portada.".to_string()
            } else {
                err
            });
        }
        let non_empty = std::fs::metadata(output_path)
            .map(|m| m.len() > 0)
            .unwrap_or(false);
        if !non_empty {
            return Err("El fotograma extraído está vacío.".to_string());
        }
        Ok(())
    };

    match run_extract(seek_secs) {
        Ok(()) => Ok(()),
        Err(_) if seek_secs > 0.0 => run_extract(0.0),
        Err(e) => Err(e),
    }
}

fn compute_cover_seek_secs(duration_secs: Option<f64>, percent: f64) -> f64 {
    let Some(dur) = duration_secs.filter(|d| d.is_finite() && *d > 0.0) else {
        return 0.0;
    };
    let clamped_percent = if percent.is_finite() {
        percent.clamp(0.0, 99.0)
    } else {
        0.0
    };
    let raw = dur * clamped_percent / 100.0;
    let max_seek = (dur - 0.1).max(0.0);
    let clamped = raw.clamp(0.0, max_seek);
    (clamped * 100.0).round() / 100.0
}

#[tauri::command]
pub async fn ffmpeg_convert_batch(
    app: AppHandle,
    state: State<'_, FfmpegState>,
    jobs: Vec<FfmpegJobRequest>,
    output_dir: String,
) -> Result<FfmpegBatchResult, String> {
    if jobs.is_empty() {
        return Ok(FfmpegBatchResult {
            completed: 0,
            failed: Vec::new(),
            warnings: Vec::new(),
            cancelled: false,
            output_paths: Vec::new(),
            engine_used: "none".to_string(),
        });
    }

    let (ffmpeg_bin, engine_used) = resolve_active_binary(&app)
        .ok_or_else(|| "FFmpeg no está disponible en el sistema ni en caché local.".to_string())?;

    let cancel_flag = Arc::clone(&state.cancelled);
    cancel_flag.store(false, Ordering::Relaxed);

    tauri::async_runtime::spawn_blocking(move || {
        let out_dir = PathBuf::from(&output_dir);
        if !out_dir.exists() {
            std::fs::create_dir_all(&out_dir)
                .map_err(|e| format!("No se pudo crear la carpeta de destino: {e}"))?;
        }

        let total_jobs = jobs.len();
        let mut completed = 0usize;
        let mut failed: Vec<String> = Vec::new();
        let mut warnings: Vec<String> = Vec::new();
        let mut output_paths: Vec<String> = Vec::new();

        for (job_index, job) in jobs.into_iter().enumerate() {
            if cancel_flag.load(Ordering::Relaxed) {
                return Ok(FfmpegBatchResult {
                    completed,
                    failed,
                    warnings,
                    cancelled: true,
                    output_paths,
                    engine_used,
                });
            }

            let input_path_buf = PathBuf::from(&job.input_path);
            let output_path =
                resolve_unique_output_path(&out_dir, &job.output_filename, &input_path_buf);
            let output_path_str = output_path.to_string_lossy().to_string();

            let _ = app.emit(
                "velox://ffmpeg-progress",
                FfmpegProgressPayload {
                    job_index,
                    total_jobs,
                    file_name: job.file_name.clone(),
                    target_format: job.target_format.clone(),
                    progress: 0.0,
                    status: "converting".to_string(),
                    output_path: Some(output_path_str.clone()),
                    error: None,
                    warning: None,
                },
            );

            let duration_secs = job
                .duration_secs
                .filter(|d| d.is_finite() && *d > 0.0)
                .or_else(|| {
                    probe_stderr_with_ffmpeg(&ffmpeg_bin, &job.input_path)
                        .ok()
                        .and_then(|text| parse_duration_from_stderr(&text))
                });

            let mut temp_frame_cover: Option<PathBuf> = None;
            let mut active_extra_inputs = job.extra_input_args.clone();
            let mut active_codec_args = job.codec_args.clone();

            if let Some(raw_seek_secs) = job.extract_video_frame_seek_secs {
                let seek_secs = if raw_seek_secs > 0.0 {
                    raw_seek_secs
                } else if let Some(percent) = job.extract_video_frame_percent {
                    compute_cover_seek_secs(duration_secs, percent)
                } else {
                    raw_seek_secs
                };
                let unique_id = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0);
                let tmp_path = std::env::temp_dir()
                    .join(format!("velox_frame_cover_{job_index}_{unique_id}.jpg"));
                match extract_video_frame_to_jpeg(&ffmpeg_bin, &job.input_path, &tmp_path, seek_secs) {
                    Ok(()) => {
                        active_extra_inputs.push("-i".to_string());
                        active_extra_inputs.push(tmp_path.to_string_lossy().to_string());
                        temp_frame_cover = Some(tmp_path);
                    }
                    Err(err) => {
                        let _ = std::fs::remove_file(&tmp_path);
                        let w = format!(
                            "{}: no se pudo extraer el fotograma como portada ({err})",
                            job.file_name
                        );
                        warnings.push(w);
                        if let Some(fallback) = job.fallback_codec_args.clone() {
                            active_codec_args = fallback;
                        }
                    }
                }
            }

            let mut cmd = Command::new(&ffmpeg_bin);
            configure_cmd(&mut cmd);
            cmd.args([
                "-y",
                "-nostdin",
                "-progress",
                "pipe:1",
                "-loglevel",
                "error",
                "-i",
                &job.input_path,
            ]);
            cmd.args(&active_extra_inputs);
            cmd.args(&active_codec_args);
            cmd.arg(&output_path_str);
            cmd.stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(err) => {
                    let msg = format!("{}: {err}", job.file_name);
                    failed.push(msg.clone());
                    let _ = app.emit(
                        "velox://ffmpeg-progress",
                        FfmpegProgressPayload {
                            job_index,
                            total_jobs,
                            file_name: job.file_name,
                            target_format: job.target_format,
                            progress: 0.0,
                            status: "error".to_string(),
                            output_path: None,
                            error: Some(msg),
                            warning: None,
                        },
                    );
                    continue;
                }
            };

            let stdout = child.stdout.take();
            let stderr = child.stderr.take();

            let progress_handle = stdout.map(|out| {
                let app_clone = app.clone();
                let file_name = job.file_name.clone();
                let target_format = job.target_format.clone();
                let out_str = output_path_str.clone();
                std::thread::spawn(move || {
                    let reader = BufReader::new(out);
                    for line in reader.lines().map_while(Result::ok) {
                        if let Some(val) = line
                            .strip_prefix("out_time_us=")
                            .or_else(|| line.strip_prefix("out_time_ms="))
                            && let Ok(us) = val.trim().parse::<f64>()
                            && let Some(dur) = duration_secs
                            && dur > 0.0
                        {
                            let ratio = (us / 1_000_000.0 / dur).clamp(0.0, 0.99);
                            let _ = app_clone.emit(
                                "velox://ffmpeg-progress",
                                FfmpegProgressPayload {
                                    job_index,
                                    total_jobs,
                                    file_name: file_name.clone(),
                                    target_format: target_format.clone(),
                                    progress: ratio,
                                    status: "converting".to_string(),
                                    output_path: Some(out_str.clone()),
                                    error: None,
                                    warning: None,
                                },
                            );
                        }
                    }
                })
            });

            let stderr_handle = stderr.map(|err_pipe| {
                std::thread::spawn(move || {
                    let mut buf = String::new();
                    let _ = std::io::Read::read_to_string(&mut BufReader::new(err_pipe), &mut buf);
                    buf
                })
            });

            let mut was_cancelled = false;
            let exit_ok = loop {
                if cancel_flag.load(Ordering::Relaxed) {
                    let _ = child.kill();
                    let _ = child.wait();
                    was_cancelled = true;
                    break false;
                }
                match child.try_wait() {
                    Ok(Some(status)) => break status.success(),
                    Ok(None) => std::thread::sleep(Duration::from_millis(80)),
                    Err(_) => break false,
                }
            };

            if let Some(h) = progress_handle {
                let _ = h.join();
            }
            let err_text = stderr_handle
                .and_then(|h| h.join().ok())
                .unwrap_or_default()
                .trim()
                .to_string();

            if let Some(ref tmp) = temp_frame_cover {
                let _ = std::fs::remove_file(tmp);
            }

            if was_cancelled {
                let _ = std::fs::remove_file(&output_path);
                return Ok(FfmpegBatchResult {
                    completed,
                    failed,
                    warnings,
                    cancelled: true,
                    output_paths,
                    engine_used,
                });
            }

            if exit_ok {
                let mut job_warning: Option<String> = None;
                if let (Some(cover_name), Some(stream_idx)) =
                    (job.cover_output_filename.as_deref(), job.cover_stream_index)
                {
                    let cover_path =
                        resolve_unique_output_path(&out_dir, cover_name, &input_path_buf);
                    if let Err(e) = extract_cover_to_sidecar(
                        &ffmpeg_bin,
                        &job.input_path,
                        &cover_path,
                        stream_idx,
                        job.cover_codec.as_deref(),
                    ) {
                        let w = format!("{}: no se pudo guardar la carátula aparte ({e})", job.file_name);
                        warnings.push(w.clone());
                        job_warning = Some(w);
                    }
                }

                completed += 1;
                output_paths.push(output_path_str.clone());
                let _ = app.emit(
                    "velox://ffmpeg-progress",
                    FfmpegProgressPayload {
                        job_index,
                        total_jobs,
                        file_name: job.file_name,
                        target_format: job.target_format,
                        progress: 1.0,
                        status: "done".to_string(),
                        output_path: Some(output_path_str),
                        error: None,
                        warning: job_warning,
                    },
                );
            } else {
                let _ = std::fs::remove_file(&output_path);
                let msg = if err_text.is_empty() {
                    format!("Error al convertir {}", job.file_name)
                } else {
                    format!("{}: {}", job.file_name, err_text)
                };
                failed.push(msg.clone());
                let _ = app.emit(
                    "velox://ffmpeg-progress",
                    FfmpegProgressPayload {
                        job_index,
                        total_jobs,
                        file_name: job.file_name,
                        target_format: job.target_format,
                        progress: 0.0,
                        status: "error".to_string(),
                        output_path: None,
                        error: Some(msg),
                        warning: None,
                    },
                );
            }
        }

        Ok(FfmpegBatchResult {
            completed,
            failed,
            warnings,
            cancelled: false,
            output_paths,
            engine_used,
        })
    })
    .await
    .map_err(|e| format!("Error interno al ejecutar FFmpeg: {e}"))?
}
