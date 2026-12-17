use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegJobRequest {
    pub input_path: String,
    pub file_name: String,
    pub output_filename: String,
    pub target_format: String,
    /// Codec/filter args between `-i <input>` and `<output>`
    pub codec_args: Vec<String>,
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
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegBatchResult {
    pub completed: usize,
    pub failed: Vec<String>,
    pub cancelled: bool,
    pub output_paths: Vec<String>,
}

fn configure_cmd(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

fn probe_duration_secs(input_path: &str) -> Option<f64> {
    let mut cmd = Command::new("ffprobe");
    configure_cmd(&mut cmd);
    cmd.args([
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        input_path,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());

    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.trim().parse::<f64>().ok().filter(|d| d.is_finite() && *d > 0.0)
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

#[tauri::command]
pub fn ffmpeg_is_available() -> bool {
    let mut cmd = Command::new("ffmpeg");
    configure_cmd(&mut cmd);
    cmd.arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    cmd.status().map(|s| s.success()).unwrap_or(false)
}

#[tauri::command]
pub fn ffmpeg_cancel(state: State<'_, FfmpegState>) {
    state.cancelled.store(true, Ordering::Relaxed);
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
            cancelled: false,
            output_paths: Vec::new(),
        });
    }

    if !ffmpeg_is_available() {
        return Err("FFmpeg no está instalado o no se encuentra en el PATH del sistema.".to_string());
    }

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
        let mut output_paths: Vec<String> = Vec::new();

        for (job_index, job) in jobs.into_iter().enumerate() {
            if cancel_flag.load(Ordering::Relaxed) {
                return Ok(FfmpegBatchResult {
                    completed,
                    failed,
                    cancelled: true,
                    output_paths,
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
                },
            );

            let duration_secs = probe_duration_secs(&job.input_path);

            let mut cmd = Command::new("ffmpeg");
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
            cmd.args(&job.codec_args);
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

            if was_cancelled {
                let _ = std::fs::remove_file(&output_path);
                return Ok(FfmpegBatchResult {
                    completed,
                    failed,
                    cancelled: true,
                    output_paths,
                });
            }

            if exit_ok {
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
                    },
                );
            }
        }

        Ok(FfmpegBatchResult {
            completed,
            failed,
            cancelled: false,
            output_paths,
        })
    })
    .await
    .map_err(|e| format!("Error interno al ejecutar FFmpeg: {e}"))?
}
