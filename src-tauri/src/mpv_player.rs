use libmpv2::Mpv;
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, WebviewWindow, window::Color};

/// Broadband 0 dBFS AGC + Brickwall Peak Limiter matching Velox's transparent
/// channel-coupled compressor (`c=1` preserves stereo imaging & frequency balance).
const MPV_0DB_FILTER: &str =
    "lavfi=[dynaudnorm=f=150:g=15:p=0.95:m=15.0:r=0.35:n=1:c=1,alimiter=limit=0.9885:attack=5:release=50:level=disabled]";

pub const VELOX_IDLE_BG: Color = Color(11, 15, 23, 255);
pub const VELOX_TRANSPARENT_BG: Color = Color(0, 0, 0, 0);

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
                let child_hwnd = unsafe {
                    create_win32_child(parent_hwnd, size.width as i32, size.height as i32)?
                };
                Ok(Self {
                    wid: child_hwnd as i64,
                    child_hwnd: child_hwnd as isize,
                })
            }
            #[cfg(target_os = "linux")]
            RawWindowHandle::Xlib(xlib) => {
                let child_win =
                    create_x11_child(xlib.window as u32, size.width as u16, size.height as u16)?;
                Ok(Self {
                    wid: child_win as i64,
                    x11_window: Some(child_win),
                })
            }
            _ => Err("Unsupported native window handle for libmpv embedding".to_string()),
        }
    }

    fn set_visible(&self, visible: bool, width: u32, height: u32) {
        #[cfg(target_os = "windows")]
        unsafe {
            use windows_sys::Win32::Foundation::HWND;
            use windows_sys::Win32::Graphics::Gdi::{
                RDW_INVALIDATE, RDW_UPDATENOW, RedrawWindow,
            };
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                HWND_BOTTOM, SW_HIDE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
                SetWindowPos, ShowWindow,
            };

            let hwnd = self.child_hwnd as HWND;
            if visible {
                let flags = if width > 0 && height > 0 {
                    SWP_NOACTIVATE | SWP_SHOWWINDOW
                } else {
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW
                };
                SetWindowPos(
                    hwnd,
                    HWND_BOTTOM,
                    0,
                    0,
                    width.max(1) as i32,
                    height.max(1) as i32,
                    flags,
                );
                RedrawWindow(
                    hwnd,
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    RDW_INVALIDATE | RDW_UPDATENOW,
                );
            } else {
                ShowWindow(hwnd, SW_HIDE);
            }
        }

        #[cfg(target_os = "linux")]
        if let Some(win) = self.x11_window {
            set_x11_child_visible(win, visible, width as u16, height as u16);
        }

        #[cfg(not(any(target_os = "windows", target_os = "linux")))]
        let _ = (visible, width, height);
    }

    fn resize(&self, width: u32, height: u32, visible: bool) {
        if width == 0 || height == 0 {
            return;
        }

        #[cfg(target_os = "windows")]
        unsafe {
            use windows_sys::Win32::Foundation::HWND;
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                HWND_BOTTOM, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_SHOWWINDOW, SetWindowPos,
            };
            let flags = if visible {
                SWP_NOACTIVATE | SWP_SHOWWINDOW
            } else {
                SWP_NOACTIVATE | SWP_HIDEWINDOW
            };
            SetWindowPos(
                self.child_hwnd as HWND,
                HWND_BOTTOM,
                0,
                0,
                width as i32,
                height as i32,
                flags,
            );
        }

        #[cfg(target_os = "linux")]
        if let Some(win) = self.x11_window {
            resize_x11_child(win, width as u16, height as u16);
            if !visible {
                set_x11_child_visible(win, false, width as u16, height as u16);
            }
        }

        #[cfg(not(any(target_os = "windows", target_os = "linux")))]
        let _ = (width, height, visible);
    }
}

pub fn force_redraw_window(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    if let Ok(handle) = window.window_handle()
        && let RawWindowHandle::Win32(win32) = handle.as_raw()
    {
        unsafe {
            use windows_sys::Win32::Foundation::HWND;
            use windows_sys::Win32::Graphics::Gdi::{
                RDW_ALLCHILDREN, RDW_INVALIDATE, RDW_UPDATENOW, RedrawWindow,
            };
            RedrawWindow(
                win32.hwnd.get() as HWND,
                std::ptr::null(),
                std::ptr::null_mut(),
                RDW_INVALIDATE | RDW_UPDATENOW | RDW_ALLCHILDREN,
            );
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = window;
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
        CS_HREDRAW, CS_VREDRAW, CreateWindowExW, DefWindowProcW, GWL_STYLE, GetWindowLongPtrW,
        HWND_BOTTOM, RegisterClassW, SWP_HIDEWINDOW, SWP_NOACTIVATE, SetWindowLongPtrW,
        SetWindowPos, WNDCLASSW, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
    };

    let class_name: Vec<u16> = "VeloxMpvSurface\0".encode_utf16().collect();
    unsafe {
        // Ensure the parent window clips child HWNDs (WebView2 + mpv surface)
        let parent_style = GetWindowLongPtrW(parent, GWL_STYLE);
        if (parent_style & WS_CLIPCHILDREN as isize) == 0 {
            SetWindowLongPtrW(parent, GWL_STYLE, parent_style | WS_CLIPCHILDREN as isize);
        }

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

        // Start hidden so the idle/audio UI never leaks a black or transparent child surface
        let hwnd = CreateWindowExW(
            0,
            class_name.as_ptr(),
            null(),
            WS_CHILD | WS_CLIPSIBLINGS,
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

        SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            0,
            0,
            width.max(1),
            height.max(1),
            SWP_NOACTIVATE | SWP_HIDEWINDOW,
        );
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

    conn.configure_window(
        win,
        &ConfigureWindowAux::new().stack_mode(StackMode::BELOW),
    )
    .map_err(|e| e.to_string())?;
    conn.flush().map_err(|e| e.to_string())?;
    Ok(win)
}

#[cfg(target_os = "linux")]
fn set_x11_child_visible(win: u32, visible: bool, width: u16, height: u16) {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{ConfigureWindowAux, ConnectionExt, StackMode};

    if let Ok((conn, _)) = x11rb::connect(None) {
        if visible {
            let _ = conn.configure_window(
                win,
                &ConfigureWindowAux::new()
                    .width(width.max(1) as u32)
                    .height(height.max(1) as u32)
                    .stack_mode(StackMode::BELOW),
            );
            let _ = conn.map_window(win);
        } else {
            let _ = conn.unmap_window(win);
        }
        let _ = conn.flush();
    }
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
    active_media: Arc<AtomicBool>,
    active_video: Arc<AtomicBool>,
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

    pub fn stop_and_clear(&self, window: &WebviewWindow) {
        if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
        {
            ctrl.active_media.store(false, Ordering::Relaxed);
            ctrl.active_video.store(false, Ordering::Relaxed);
            if let Ok(mpv) = ctrl.mpv.lock() {
                let _ = mpv.command("stop", &[]);
                let _ = mpv.set_property("pause", true);
            }
            ctrl.surface.set_visible(false, 0, 0);
        }
        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        force_redraw_window(window);
    }

    pub fn sync_window(&self, window: &WebviewWindow) {
        let has_video = if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
        {
            let active_video = ctrl.active_video.load(Ordering::Relaxed);
            if active_video {
                let size = window
                    .inner_size()
                    .unwrap_or(tauri::PhysicalSize::new(1280, 720));
                let _ = window.set_background_color(Some(VELOX_TRANSPARENT_BG));
                ctrl.surface.set_visible(true, size.width, size.height);
            } else {
                ctrl.surface.set_visible(false, 0, 0);
                let _ = window.set_background_color(Some(VELOX_IDLE_BG));
            }
            active_video
        } else {
            let _ = window.set_background_color(Some(VELOX_IDLE_BG));
            false
        };

        if !has_video {
            let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        }
        force_redraw_window(window);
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
pub fn mpv_init(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, MpvState>,
) -> Result<(), String> {
    let mut guard = state.controller.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        return Ok(());
    }

    let _ = window.set_background_color(Some(VELOX_IDLE_BG));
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
    let active_media = Arc::new(AtomicBool::new(false));
    let active_video = Arc::new(AtomicBool::new(false));

    let poller_mpv = Arc::clone(&mpv_arc);
    let poller_stop = Arc::clone(&stop_flag);
    let poller_active = Arc::clone(&active_media);
    std::thread::spawn(move || {
        let mut last_eof = false;
        while !poller_stop.load(Ordering::Relaxed) {
            if !poller_active.load(Ordering::Relaxed) {
                last_eof = false;
                std::thread::sleep(Duration::from_millis(120));
                continue;
            }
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
        active_media,
        active_video,
    });
    Ok(())
}

#[tauri::command]
pub fn mpv_resize(width: u32, height: u32, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    if let Some(ctrl) = guard.as_ref() {
        let visible = ctrl.active_video.load(Ordering::Relaxed);
        ctrl.surface.resize(width, height, visible);
    }
    Ok(())
}

#[tauri::command]
pub fn mpv_load(
    path: String,
    is_video: Option<bool>,
    window: WebviewWindow,
    state: State<'_, MpvState>,
) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;

    let video_mode = is_video.unwrap_or(true);
    ctrl.active_media.store(true, Ordering::Relaxed);
    ctrl.active_video.store(video_mode, Ordering::Relaxed);

    if video_mode {
        let _ = window.set_background_color(Some(VELOX_TRANSPARENT_BG));
        let size = window
            .inner_size()
            .unwrap_or(tauri::PhysicalSize::new(1280, 720));
        ctrl.surface.set_visible(true, size.width, size.height);
    } else {
        ctrl.surface.set_visible(false, 0, 0);
        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
    }
    force_redraw_window(&window);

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
    let cmd = if forward {
        "frame-step"
    } else {
        "frame-back-step"
    };
    mpv.command(cmd, &[]).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mpv_set_volume(volume: f64, muted: bool, state: State<'_, MpvState>) -> Result<(), String> {
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let vol_pct = (volume.clamp(0.0, 1.0) * 100.0).round();
    mpv.set_property("volume", vol_pct)
        .map_err(|e| e.to_string())?;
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
    mpv.set_property("loop-file", val)
        .map_err(|e| e.to_string())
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
pub fn mpv_stop(window: WebviewWindow, state: State<'_, MpvState>) -> Result<(), String> {
    state.stop_and_clear(&window);
    Ok(())
}
