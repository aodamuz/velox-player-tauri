use libmpv2::Mpv;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

/// Broadband 0 dBFS AGC + Brickwall Peak Limiter matching Velox's transparent
/// channel-coupled compressor (`c=1` preserves stereo imaging & frequency balance).
const MPV_0DB_FILTER: &str =
    "lavfi=[dynaudnorm=f=150:g=15:p=0.95:m=15.0:r=0.35:n=1:c=1,alimiter=limit=0.9885:attack=5:release=50:level=disabled]";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvPlaybackState {
    pub current_time: f64,
    pub duration: f64,
    pub is_playing: bool,
    pub eof_reached: bool,
}

struct NativeSurface {
    wid: i64,
    #[cfg(target_os = "windows")]
    child_hwnd: isize,
    #[cfg(target_os = "linux")]
    x11_window: Option<u32>,
}

impl NativeSurface {
    fn create(window: &WebviewWindow) -> Result<Self, String> {
        let handle = window.window_handle().map_err(|e| e.to_string())?;
        let size = window.inner_size().map_err(|e| e.to_string())?;

        match handle.as_raw() {
            #[cfg(target_os = "windows")]
            RawWindowHandle::Win32(win32) => {
                let parent_hwnd = win32.hwnd.get() as windows_sys::Win32::Foundation::HWND;
                let child_hwnd = unsafe { create_win32_child(parent_hwnd, size.width as i32, size.height as i32)? };
                Ok(Self {
                    wid: child_hwnd as i64,
                    child_hwnd: child_hwnd as isize,
                })
            }
            #[cfg(target_os = "linux")]
            RawWindowHandle::Xlib(xlib) => {
                let child_win = create_x11_child(xlib.window as u32, size.width as u16, size.height as u16)?;
                Ok(Self {
                    wid: child_win as i64,
                    x11_window: Some(child_win),
                })
            }
            _ => Err("Unsupported native window handle for libmpv embedding".to_string()),
        }
    }

    fn resize(&self, width: u32, height: u32) {
        #[cfg(target_os = "windows")]
        unsafe {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                HWND_BOTTOM, SWP_NOACTIVATE, SetWindowPos,
            };
            SetWindowPos(
                self.child_hwnd as windows_sys::Win32::Foundation::HWND,
                HWND_BOTTOM,
                0,
                0,
                width as i32,
                height as i32,
                SWP_NOACTIVATE,
            );
        }

        #[cfg(target_os = "linux")]
        if let Some(win) = self.x11_window {
            resize_x11_child(win, width as u16, height as u16);
        }

        #[cfg(not(any(target_os = "windows", target_os = "linux")))]
        let _ = (width, height);
    }
}

#[cfg(target_os = "windows")]
unsafe fn create_win32_child(
    parent: windows_sys::Win32::Foundation::HWND,
    width: i32,
    height: i32,
) -> Result<windows_sys::Win32::Foundation::HWND, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Graphics::Gdi::{BLACK_BRUSH, GetStockObject};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CS_HREDRAW, CS_VREDRAW, CreateWindowExW, DefWindowProcW, HWND_BOTTOM, RegisterClassW,
        SWP_NOACTIVATE, SetWindowPos, WNDCLASSW, WS_CHILD, WS_CLIPSIBLINGS, WS_VISIBLE,
    };

    let class_name: Vec<u16> = "VeloxMpvSurface\0".encode_utf16().collect();
    unsafe {
        let wc = WNDCLASSW {
            style: CS_HREDRAW | CS_VREDRAW,
            lpfnWndProc: Some(DefWindowProcW),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: null_mut(),
            hIcon: null_mut(),
            hCursor: null_mut(),
            hbrBackground: GetStockObject(BLACK_BRUSH),
            lpszMenuName: null(),
            lpszClassName: class_name.as_ptr(),
        };
        RegisterClassW(&wc);

        let hwnd = CreateWindowExW(
            0,
            class_name.as_ptr(),
            null(),
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
            0,
            0,
            width.max(1),
            height.max(1),
            parent,
            null_mut(),
            null_mut(),
            null(),
        );

        if hwnd.is_null() {
            return Err("Failed to create Win32 child HWND for libmpv".to_string());
        }

        SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, width.max(1), height.max(1), SWP_NOACTIVATE);
        Ok(hwnd)
    }
}

#[cfg(target_os = "linux")]
fn create_x11_child(parent: u32, width: u16, height: u16) -> Result<u32, String> {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{
        ConfigureWindowAux, ConnectionExt, CreateWindowAux, StackMode, WindowClass,
    };

    let (conn, screen_num) = x11rb::connect(None).map_err(|e| e.to_string())?;
    let screen = &conn.setup().roots[screen_num];
    let win = conn.generate_id().map_err(|e| e.to_string())?;

    conn.create_window(
        x11rb::COPY_FROM_PARENT as u8,
        win,
        parent,
        0,
        0,
        width.max(1),
        height.max(1),
        0,
        WindowClass::INPUT_OUTPUT,
        0,
        &CreateWindowAux::new().background_pixel(screen.black_pixel),
    )
    .map_err(|e| e.to_string())?;

    conn.map_window(win).map_err(|e| e.to_string())?;
    conn.configure_window(
        win,
        &ConfigureWindowAux::new().stack_mode(StackMode::BELOW),
    )
    .map_err(|e| e.to_string())?;
    conn.flush().map_err(|e| e.to_string())?;
    Ok(win)
}

#[cfg(target_os = "linux")]
fn resize_x11_child(win: u32, width: u16, height: u16) {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{ConfigureWindowAux, ConnectionExt, StackMode};

    if let Ok((conn, _)) = x11rb::connect(None) {
        let _ = conn.configure_window(
            win,
            &ConfigureWindowAux::new()
                .width(width.max(1) as u32)
                .height(height.max(1) as u32)
                .stack_mode(StackMode::BELOW),
        );
        let _ = conn.flush();
    }
}

pub struct MpvController {
    mpv: Arc<Mutex<Mpv>>,
    surface: NativeSurface,
    stop_flag: Arc<AtomicBool>,
}

pub struct MpvState {
    controller: Mutex<Option<MpvController>>,
}

impl MpvState {
    pub fn new() -> Self {
        Self {
            controller: Mutex::new(None),
        }
    }

    pub fn pause_if_running(&self) {
        if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
            && let Ok(mpv) = ctrl.mpv.lock()
        {
            let _ = mpv.set_property("pause", true);
        }
    }
}

impl Drop for MpvController {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn mpv_is_available() -> bool {
    true
}

#[tauri::command]
pub fn mpv_init(app: AppHandle, window: WebviewWindow, state: State<'_, MpvState>) -> Result<(), String> {
    let mut guard = state.controller.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Ok(());
    }

    let surface = NativeSurface::create(&window)?;
    let wid = surface.wid;

    let mpv = Mpv::with_initializer(|init| {
        init.set_option("wid", wid)?;
        init.set_option("vo", "gpu")?;
        init.set_option("hwdec", "auto-safe")?;
        init.set_option("keep-open", "yes")?;
        init.set_option("osc", "no")?;
        init.set_option("osd-level", "0")?;
        init.set_option("input-default-bindings", "no")?;
        init.set_option("input-vo-keyboard", "no")?;
        init.set_option("audio-display", "no")?;
        Ok(())
    })
    .map_err(|e| format!("Failed to initialize libmpv: {e}"))?;

    let mpv_arc = Arc::new(Mutex::new(mpv));
    let stop_flag = Arc::new(AtomicBool::new(false));

    let poller_mpv = Arc::clone(&mpv_arc);
    let poller_stop = Arc::clone(&stop_flag);
    std::thread::spawn(move || {
        let mut last_eof = false;
        while !poller_stop.load(Ordering::Relaxed) {
            if let Ok(mpv) = poller_mpv.lock() {
                let current_time = mpv.get_property::<f64>("time-pos").unwrap_or(0.0);
                let duration = mpv.get_property::<f64>("duration").unwrap_or(0.0);
                let paused = mpv.get_property::<bool>("pause").unwrap_or(true);
                let eof = mpv.get_property::<bool>("eof-reached").unwrap_or(false);

                let eof_edge = eof && !last_eof;
                last_eof = eof;

                let _ = app.emit(
                    "mpv://state",
                    MpvPlaybackState {
                        current_time,
                        duration,
                        is_playing: !paused && !eof,
                        eof_reached: eof_edge,
                    },
                );
            }
            std::thread::sleep(Duration::from_millis(80));
        }
    });

    *guard = Some(MpvController {
        mpv: mpv_arc,
        surface,
        stop_flag,
    });
    Ok(())
}

#[tauri::command]
pub fn mpv_resize(width: u32, height: u32, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    if let Some(ctrl) = guard.as_ref() {
        ctrl.surface.resize(width, height);
    }
    Ok(())
}

#[tauri::command]
pub fn mpv_load(path: String, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    mpv.command("loadfile", &[&path, "replace"])
        .map_err(|e| e.to_string())?;
    mpv.set_property("pause", false).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn mpv_play_pause(play: Option<bool>, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    match play {
        Some(p) => mpv.set_property("pause", !p).map_err(|e| e.to_string()),
        None => mpv.command("cycle", &["pause"]).map_err(|e| e.to_string()),
    }
}

#[tauri::command]
pub fn mpv_seek(seconds: f64, relative: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let mode = if relative { "relative" } else { "absolute" };
    let sec_str = format!("{seconds:.3}");
    mpv.command("seek", &[&sec_str, mode])
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_frame_step(forward: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let cmd = if forward { "frame-step" } else { "frame-back-step" };
    mpv.command(cmd, &[]).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_volume(volume: f64, muted: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let vol_pct = (volume.clamp(0.0, 1.0) * 100.0).round();
    mpv.set_property("volume", vol_pct).map_err(|e| e.to_string())?;
    mpv.set_property("mute", muted).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_speed(speed: f64, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    mpv.set_property("speed", speed.clamp(0.25, 4.0))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_loop(looping: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let val = if looping { "inf" } else { "no" };
    mpv.set_property("loop-file", val).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_compressor(enabled: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let af = if enabled { MPV_0DB_FILTER } else { "" };
    mpv.set_property("af", af).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_stop(state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    if let Some(ctrl) = guard.as_ref()
        && let Ok(mpv) = ctrl.mpv.lock()
    {
        let _ = mpv.command("stop", &[]);
    }
    Ok(())
}
