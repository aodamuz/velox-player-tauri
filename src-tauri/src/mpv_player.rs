use crate::mpv_dyn::{self, DynMpv};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::Serialize;
use std::ptr::{null, null_mut};
use std::sync::{
    Arc, Condvar, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::thread::JoinHandle;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State, WebviewWindow, window::Color};
use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, POINT, RECT, TRUE, WPARAM};
use windows_sys::Win32::Graphics::Dwm::{
    DWMWA_TRANSITIONS_FORCEDISABLED, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
    DWMWCP_ROUND, DwmSetWindowAttribute,
};
use windows_sys::Win32::Graphics::Gdi::{
    BLACK_BRUSH, ClientToScreen, GetStockObject, RDW_ERASE, RDW_INVALIDATE, RDW_UPDATENOW,
    RedrawWindow,
};
use windows_sys::Win32::UI::Shell::{
    DefSubclassProc, GetWindowSubclass, RemoveWindowSubclass, SetWindowSubclass,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CS_HREDRAW, CS_VREDRAW, CreateWindowExW, DefWindowProcW, DestroyWindow, GWLP_USERDATA,
    GetClientRect, GetWindowLongPtrW, IsIconic, IsWindow, IsWindowVisible, IsZoomed, MA_NOACTIVATE,
    RegisterClassW, SIZE_MINIMIZED, SW_HIDE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER,
    SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SetWindowLongPtrW, SetWindowPos, ShowWindow,
    WINDOWPOS, WM_ACTIVATE, WM_CLOSE, WM_ERASEBKGND, WM_MOUSEACTIVATE, WM_MOVE, WM_NCDESTROY,
    WM_SHOWWINDOW, WM_SIZE, WM_WINDOWPOSCHANGED, WNDCLASSW, WS_CLIPCHILDREN, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW, WS_POPUP,
};

/// Transparent Volume Leveler (zero-saturation loudness normalizer + peak safety guard):
/// 1) `dynaudnorm` smoothly balances quiet and loud tracks to -15 dBFS RMS while capping peaks below -1.0 dBFS.
/// 2) `alimiter` acts purely as a unity-gain safety peak guard (-0.5 dBFS) without overdrive or saturation.
const MPV_0DB_FILTER: &str =
    "lavfi=[dynaudnorm=f=350:g=15:p=0.89:m=12.0:r=0.18:n=1:c=1:b=1,alimiter=level_in=1.0:limit=0.94:attack=5:release=60:asc=1:level=disabled]";
const MPV_FALLBACK_FILTER: &str =
    "lavfi=[dynaudnorm=f=350:g=15:p=0.89:m=12.0:r=0.18:n=1:c=1:b=1]";

pub const VELOX_IDLE_BG: Color = Color(8, 9, 13, 255);
pub const VELOX_TRANSPARENT_BG: Color = Color(0, 0, 0, 0);

const VELOX_BACKING_SUBCLASS_ID: usize = 0x5645_4C58;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvPlaybackState {
    pub current_time: f64,
    pub duration: f64,
    pub is_playing: bool,
    pub eof_reached: bool,
    pub vo_configured: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvErrorPayload {
    pub message: String,
    pub source: String,
}

#[derive(Default)]
struct PollerSignal {
    active_media: bool,
    playing: bool,
    force_poll: bool,
    stop: bool,
}

struct PollerWake {
    state: Mutex<PollerSignal>,
    cvar: Condvar,
}

impl PollerWake {
    fn new() -> Self {
        Self {
            state: Mutex::new(PollerSignal::default()),
            cvar: Condvar::new(),
        }
    }

    fn update<F: FnOnce(&mut PollerSignal)>(&self, f: F) {
        if let Ok(mut guard) = self.state.lock() {
            f(&mut guard);
            self.cvar.notify_all();
        }
    }

    fn request_poll(&self, playing_hint: Option<bool>) {
        self.update(|s| {
            s.force_poll = true;
            if let Some(p) = playing_hint {
                s.playing = p;
            }
        });
    }

    fn request_stop(&self) {
        self.update(|s| {
            s.active_media = false;
            s.playing = false;
            s.force_poll = false;
            s.stop = true;
        });
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Win32BackingGeometry {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    visible: bool,
    zoomed: bool,
}

struct Win32BackingSync {
    backing_hwnd: isize,
    active_video: Arc<AtomicBool>,
    last_state: Arc<Mutex<Option<Win32BackingGeometry>>>,
}

struct NativeSurface {
    wid: i64,
    parent_hwnd: isize,
    backing_hwnd: isize,
    last_state: Arc<Mutex<Option<Win32BackingGeometry>>>,
}

struct DetachedSurface {
    backing_hwnd: isize,
}

impl NativeSurface {
    fn create(window: &WebviewWindow, active_video: Arc<AtomicBool>) -> Result<Self, String> {
        let handle = window.window_handle().map_err(|e| e.to_string())?;
        match handle.as_raw() {
            RawWindowHandle::Win32(win32) => {
                let parent_hwnd = win32.hwnd.get() as HWND;
                let last_state = Arc::new(Mutex::new(None));
                let backing_hwnd = unsafe {
                    create_win32_backing(
                        parent_hwnd,
                        Arc::clone(&active_video),
                        Arc::clone(&last_state),
                    )?
                };
                Ok(Self {
                    wid: backing_hwnd as isize as i64,
                    parent_hwnd: parent_hwnd as isize,
                    backing_hwnd: backing_hwnd as isize,
                    last_state,
                })
            }
            _ => Err("Unsupported native window handle for libmpv embedding on Windows".to_string()),
        }
    }

    fn set_visible(&self, visible: bool) {
        unsafe {
            sync_win32_backing(
                self.parent_hwnd as HWND,
                self.backing_hwnd as HWND,
                visible,
                &self.last_state,
                visible,
            );
        }
    }

    fn resize(&self, width: u32, height: u32, visible: bool) {
        if width == 0 || height == 0 {
            return;
        }
        unsafe {
            sync_win32_backing(
                self.parent_hwnd as HWND,
                self.backing_hwnd as HWND,
                visible,
                &self.last_state,
                false,
            );
        }
    }

    /// Hide surface and detach parent subclass immediately on the calling thread.
    /// The backing HWND stays alive until libmpv finishes shutting down.
    fn begin_detach(self) -> DetachedSurface {
        unsafe {
            detach_win32_subclass_and_hide(
                self.parent_hwnd as HWND,
                self.backing_hwnd as HWND,
                &self.last_state,
            );
        }
        DetachedSurface {
            backing_hwnd: self.backing_hwnd,
        }
    }
}

impl DetachedSurface {
    fn destroy_after_mpv_exit(self, window: &WebviewWindow) {
        let backing_hwnd = self.backing_hwnd;
        // DestroyWindow must execute on the thread that created the HWND.
        let _ = window.run_on_main_thread(move || unsafe {
            let hwnd = backing_hwnd as HWND;
            if IsWindow(hwnd) != 0 {
                DestroyWindow(hwnd);
            }
        });
    }
}

pub fn force_redraw_window(window: &WebviewWindow) {
    if let Ok(handle) = window.window_handle()
        && let RawWindowHandle::Win32(win32) = handle.as_raw()
    {
        unsafe {
            RedrawWindow(
                win32.hwnd.get() as HWND,
                null(),
                null_mut(),
                RDW_INVALIDATE | RDW_UPDATENOW,
            );
        }
    }
}

unsafe fn hide_win32_backing(
    backing_hwnd: HWND,
    last_state: &Mutex<Option<Win32BackingGeometry>>,
) {
    let should_hide = if let Ok(mut guard) = last_state.try_lock() {
        let was_visible = guard.map(|g| g.visible).unwrap_or(true);
        if let Some(prev) = guard.as_mut() {
            prev.visible = false;
        }
        was_visible
    } else {
        true
    };

    if should_hide && unsafe { IsWindow(backing_hwnd) } != 0 {
        unsafe {
            SetWindowLongPtrW(backing_hwnd, GWLP_USERDATA, 0);
            ShowWindow(backing_hwnd, SW_HIDE);
        }
    }
}

unsafe extern "system" fn win32_backing_wndproc(
    hwnd: HWND,
    msg: u32,
    w_param: WPARAM,
    l_param: LPARAM,
) -> LRESULT {
    match msg {
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        // Erase with solid BLACK_BRUSH until libmpv VO is configured, then skip GDI erase
        // so active libmpv GPU swapchain frames do not flash.
        WM_ERASEBKGND => {
            if unsafe { GetWindowLongPtrW(hwnd, GWLP_USERDATA) } != 0 {
                1
            } else {
                unsafe { DefWindowProcW(hwnd, msg, w_param, l_param) }
            }
        }
        WM_CLOSE => 0,
        _ => unsafe { DefWindowProcW(hwnd, msg, w_param, l_param) },
    }
}

unsafe extern "system" fn win32_parent_subclass_proc(
    hwnd: HWND,
    u_msg: u32,
    w_param: WPARAM,
    l_param: LPARAM,
    u_id_subclass: usize,
    dw_ref_data: usize,
) -> LRESULT {
    let data_ptr = dw_ref_data as *mut Win32BackingSync;
    if !data_ptr.is_null() {
        let data = unsafe { &*data_ptr };
        let backing_hwnd = data.backing_hwnd as HWND;
        match u_msg {
            WM_SHOWWINDOW => {
                if w_param == 0 {
                    unsafe {
                        hide_win32_backing(backing_hwnd, &data.last_state);
                    }
                } else {
                    unsafe {
                        sync_win32_backing(
                            hwnd,
                            backing_hwnd,
                            data.active_video.load(Ordering::Acquire),
                            &data.last_state,
                            true,
                        );
                    }
                }
            }
            WM_SIZE if w_param == SIZE_MINIMIZED as usize => unsafe {
                hide_win32_backing(backing_hwnd, &data.last_state);
            },
            WM_ACTIVATE => {
                let activated = (w_param & 0xFFFF) != 0;
                unsafe {
                    sync_win32_backing(
                        hwnd,
                        backing_hwnd,
                        data.active_video.load(Ordering::Acquire),
                        &data.last_state,
                        activated,
                    );
                }
            }
            WM_WINDOWPOSCHANGED => {
                let force_zorder = if l_param != 0 {
                    let wp = unsafe { &*(l_param as *const WINDOWPOS) };
                    (wp.flags & SWP_NOZORDER) == 0
                } else {
                    false
                };
                unsafe {
                    sync_win32_backing(
                        hwnd,
                        backing_hwnd,
                        data.active_video.load(Ordering::Acquire),
                        &data.last_state,
                        force_zorder,
                    );
                }
            }
            WM_MOVE | WM_SIZE => unsafe {
                sync_win32_backing(
                    hwnd,
                    backing_hwnd,
                    data.active_video.load(Ordering::Acquire),
                    &data.last_state,
                    false,
                );
            },
            WM_NCDESTROY => unsafe {
                let mut ref_data: usize = 0;
                let has = GetWindowSubclass(
                    hwnd,
                    Some(win32_parent_subclass_proc),
                    u_id_subclass,
                    &mut ref_data,
                );
                RemoveWindowSubclass(hwnd, Some(win32_parent_subclass_proc), u_id_subclass);
                if has != 0 && ref_data != 0 {
                    let boxed = Box::from_raw(ref_data as *mut Win32BackingSync);
                    let bh = boxed.backing_hwnd as HWND;
                    if IsWindow(bh) != 0 {
                        DestroyWindow(bh);
                    }
                }
            },
            _ => {}
        }
    }

    unsafe { DefSubclassProc(hwnd, u_msg, w_param, l_param) }
}

unsafe fn detach_win32_subclass_and_hide(
    parent_hwnd: HWND,
    backing_hwnd: HWND,
    last_state: &Mutex<Option<Win32BackingGeometry>>,
) {
    unsafe {
        hide_win32_backing(backing_hwnd, last_state);
        if let Ok(mut guard) = last_state.try_lock() {
            *guard = None;
        }
        if IsWindow(parent_hwnd) != 0 {
            let mut ref_data: usize = 0;
            let has = GetWindowSubclass(
                parent_hwnd,
                Some(win32_parent_subclass_proc),
                VELOX_BACKING_SUBCLASS_ID,
                &mut ref_data,
            );
            RemoveWindowSubclass(
                parent_hwnd,
                Some(win32_parent_subclass_proc),
                VELOX_BACKING_SUBCLASS_ID,
            );
            if has != 0 && ref_data != 0 {
                drop(Box::from_raw(ref_data as *mut Win32BackingSync));
            }
        }
    }
}

unsafe fn sync_win32_backing(
    parent_hwnd: HWND,
    backing_hwnd: HWND,
    active_video: bool,
    last_state: &Mutex<Option<Win32BackingGeometry>>,
    force_zorder: bool,
) {
    unsafe {
        if IsWindow(backing_hwnd) == 0 {
            return;
        }
        if !active_video || IsWindowVisible(parent_hwnd) == 0 || IsIconic(parent_hwnd) != 0 {
            hide_win32_backing(backing_hwnd, last_state);
            return;
        }

        let mut rc = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetClientRect(parent_hwnd, &mut rc) == 0 {
            return;
        }

        let width = rc.right - rc.left;
        let height = rc.bottom - rc.top;
        if width <= 0 || height <= 0 {
            hide_win32_backing(backing_hwnd, last_state);
            return;
        }

        let mut pt = POINT {
            x: rc.left,
            y: rc.top,
        };
        if ClientToScreen(parent_hwnd, &mut pt) == 0 {
            return;
        }

        let zoomed = IsZoomed(parent_hwnd) != 0;
        let next = Win32BackingGeometry {
            x: pt.x,
            y: pt.y,
            width,
            height,
            visible: true,
            zoomed,
        };

        let (need_corner, need_pos, need_show, pos_changed, size_changed) = {
            let Ok(mut guard) = last_state.try_lock() else {
                return;
            };
            let prev = *guard;
            let corner_changed = prev.map(|p| p.zoomed != zoomed).unwrap_or(true);
            let show_needed = prev.map(|p| !p.visible).unwrap_or(true);
            let moved = prev.map(|p| p.x != pt.x || p.y != pt.y).unwrap_or(true);
            let resized = prev
                .map(|p| p.width != width || p.height != height)
                .unwrap_or(true);
            let pos_needed = show_needed || moved || resized || force_zorder;
            if corner_changed || pos_needed {
                *guard = Some(next);
            }
            (corner_changed, pos_needed, show_needed, moved, resized)
        };

        if need_corner {
            let corner_pref = if zoomed {
                DWMWCP_DONOTROUND
            } else {
                DWMWCP_ROUND
            };
            let _ = DwmSetWindowAttribute(
                backing_hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                &corner_pref as *const _ as *const _,
                std::mem::size_of_val(&corner_pref) as u32,
            );
        }

        if need_pos {
            let mut flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER;
            if need_show {
                flags |= SWP_SHOWWINDOW;
            } else {
                if !pos_changed {
                    flags |= SWP_NOMOVE;
                }
                if !size_changed {
                    flags |= SWP_NOSIZE;
                }
            }

            // Place the unowned WS_POPUP video window directly behind the transparent WebView2 host.
            SetWindowPos(backing_hwnd, parent_hwnd, pt.x, pt.y, width, height, flags);
            if need_show && GetWindowLongPtrW(backing_hwnd, GWLP_USERDATA) == 0 {
                // Synchronously paint the backing surface solid black before WebView2 turns transparent.
                RedrawWindow(
                    backing_hwnd,
                    null(),
                    null_mut(),
                    RDW_INVALIDATE | RDW_ERASE | RDW_UPDATENOW,
                );
            }
        }
    }
}

unsafe fn create_win32_backing(
    parent: HWND,
    active_video: Arc<AtomicBool>,
    last_state: Arc<Mutex<Option<Win32BackingGeometry>>>,
) -> Result<HWND, String> {
    let class_name: Vec<u16> = "VeloxMpvSurface\0".encode_utf16().collect();
    unsafe {
        let wc = WNDCLASSW {
            style: CS_HREDRAW | CS_VREDRAW,
            lpfnWndProc: Some(win32_backing_wndproc),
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

        // Create an unowned WS_POPUP backing window so DWM composites the transparent WebView2
        // window directly above libmpv instead of clipping a WS_CHILD sibling behind WebView2.
        let hwnd = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            class_name.as_ptr(),
            null(),
            WS_POPUP | WS_CLIPCHILDREN,
            0,
            0,
            1,
            1,
            null_mut(),
            null_mut(),
            null_mut(),
            null(),
        );

        if hwnd.is_null() {
            return Err("Failed to create Win32 backing HWND for libmpv".to_string());
        }

        let disable_transitions: BOOL = TRUE;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED as u32,
            &disable_transitions as *const _ as *const _,
            std::mem::size_of::<BOOL>() as u32,
        );

        let sync_data = Box::new(Win32BackingSync {
            backing_hwnd: hwnd as isize,
            active_video,
            last_state,
        });
        let sync_ptr = Box::into_raw(sync_data);
        if SetWindowSubclass(
            parent,
            Some(win32_parent_subclass_proc),
            VELOX_BACKING_SUBCLASS_ID,
            sync_ptr as usize,
        ) == 0
        {
            drop(Box::from_raw(sync_ptr));
            DestroyWindow(hwnd);
            return Err("Failed to subclass parent HWND for libmpv backing sync".to_string());
        }

        Ok(hwnd)
    }
}

pub struct MpvController {
    mpv: Arc<Mutex<DynMpv>>,
    surface: NativeSurface,
    wake: Arc<PollerWake>,
    poller_handle: Option<JoinHandle<()>>,
    active_video: Arc<AtomicBool>,
}

pub struct MpvState {
    has_controller: AtomicBool,
    controller: Mutex<Option<MpvController>>,
    pending_shutdown: Mutex<Option<JoinHandle<()>>>,
}

impl MpvState {
    pub fn new() -> Self {
        Self {
            has_controller: AtomicBool::new(false),
            controller: Mutex::new(None),
            pending_shutdown: Mutex::new(None),
        }
    }

    fn wait_pending_shutdown(&self) {
        let handle = self
            .pending_shutdown
            .lock()
            .ok()
            .and_then(|mut g| g.take());
        if let Some(h) = handle {
            let _ = h.join();
        }
    }

    fn ensure_controller(
        &self,
        app: &AppHandle,
        window: &WebviewWindow,
    ) -> Result<(), String> {
        if self.has_controller.load(Ordering::Acquire) {
            return Ok(());
        }

        self.wait_pending_shutdown();

        let mut guard = self.controller.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Ok(());
        }

        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        let active_video = Arc::new(AtomicBool::new(false));
        let surface = NativeSurface::create(window, Arc::clone(&active_video))?;
        let wid = surface.wid;

        let init_with_profile = |high_perf: bool| {
            DynMpv::with_initializer(app, |init| {
                init.set_option_i64("wid", wid)?;
                if high_perf {
                    // Optimal Windows 10/11 4K60 zero-copy pipeline via libplacebo (gpu-next) + D3D11VA.
                    init.set_option_str("vo", "gpu-next")?;
                    let _ = init.set_option_str("gpu-context", "d3d11");
                    let _ = init.set_option_str("gpu-api", "d3d11");
                    let _ = init.set_option_str("d3d11-flip", "yes");
                    init.set_option_str("hwdec", "d3d11va")?;
                    let _ = init.set_option_str("hwdec-extra-frames", "32");
                } else {
                    // Safe fallback inside libmpv only if a legacy driver rejects gpu-next/d3d11va.
                    init.set_option_str("vo", "gpu")?;
                    let _ = init.set_option_str("gpu-api", "d3d11,opengl");
                    let _ = init.set_option_str("d3d11-flip", "yes");
                    let _ = init.set_option_str("opengl-dwmflush", "auto");
                    init.set_option_str("hwdec", "auto-safe")?;
                }
                let _ = init.set_option_str("vd-lavc-threads", "0");
                let _ = init.set_option_str("video-sync", "audio");
                let _ = init.set_option_str("framedrop", "vo");
                init.set_option_str("keep-open", "yes")?;
                let _ = init.set_option_str("stop-screensaver", "yes");
                // `osc` is only registered when libmpv is built with Lua support.
                let _ = init.set_option_str("osc", "no");
                init.set_option_str("osd-level", "0")?;
                init.set_option_str("input-default-bindings", "no")?;
                init.set_option_str("input-vo-keyboard", "no")?;
                init.set_option_str("audio-display", "no")?;
                let _ = init.set_option_str("background", "color");
                let _ = init.set_option_str("background-color", "#08090d");
                Ok(())
            })
        };

        let mpv = match init_with_profile(true).or_else(|primary_err| {
            // Do not retry if the DLL itself is missing.
            if primary_err.contains("libmpv-2.dll not found") {
                return Err(primary_err);
            }
            eprintln!(
                "[velox] gpu-next + d3d11va init failed ({primary_err}); retrying safe libmpv GPU profile"
            );
            init_with_profile(false)
        }) {
            Ok(instance) => instance,
            Err(e) => {
                let detached = surface.begin_detach();
                detached.destroy_after_mpv_exit(window);
                return Err(format!("Failed to initialize libmpv: {e}"));
            }
        };

        let mpv_arc = Arc::new(Mutex::new(mpv));
        let wake = Arc::new(PollerWake::new());

        let poller_mpv = Arc::clone(&mpv_arc);
        let poller_wake = Arc::clone(&wake);
        let poller_app = app.clone();
        let poller_backing_hwnd = surface.backing_hwnd;
        let poller_handle = std::thread::spawn(move || {
            let mut last_eof = false;
            let mut last_time = f64::NAN;
            let mut last_duration = f64::NAN;
            let mut last_playing: Option<bool> = None;
            let mut last_vo_configured = false;
            let mut vo_wait_ticks: u32 = 0;

            loop {
                let should_reset_cache = {
                    let mut sig = match poller_wake.state.lock() {
                        Ok(g) => g,
                        Err(_) => break,
                    };
                    let waiting_for_vo = !last_vo_configured && vo_wait_ticks < 60;
                    while !sig.stop
                        && ((!sig.active_media || (!sig.playing && !waiting_for_vo))
                            && !sig.force_poll)
                    {
                        sig = match poller_wake.cvar.wait(sig) {
                            Ok(g) => g,
                            Err(_) => return,
                        };
                    }
                    if sig.stop {
                        break;
                    }
                    sig.force_poll = false;
                    !sig.active_media
                };

                if should_reset_cache {
                    last_eof = false;
                    last_time = f64::NAN;
                    last_duration = f64::NAN;
                    last_playing = None;
                    last_vo_configured = false;
                    vo_wait_ticks = 0;
                    continue;
                }

                let mut is_playing = false;
                let mut vo_configured = false;
                let mut state_to_emit: Option<MpvPlaybackState> = None;
                let mut errors_to_emit: Vec<String> = Vec::new();
                if let Ok(mpv) = poller_mpv.lock() {
                    for _ in 0..32 {
                        match mpv.wait_event(0.0) {
                            Some(Ok(_)) => {}
                            Some(Err(e)) => {
                                errors_to_emit.push(e);
                            }
                            None => break,
                        }
                    }

                    let current_time = mpv.get_property_f64("time-pos").unwrap_or(0.0);
                    let duration = mpv.get_property_f64("duration").unwrap_or(0.0);
                    let paused = mpv.get_property_bool("pause").unwrap_or(true);
                    let eof = mpv.get_property_bool("eof-reached").unwrap_or(false);
                    vo_configured = mpv.get_property_bool("vo-configured").unwrap_or(true);

                    if vo_configured && !last_vo_configured {
                        unsafe {
                            let bh = poller_backing_hwnd as HWND;
                            if IsWindow(bh) != 0 {
                                SetWindowLongPtrW(bh, GWLP_USERDATA, 1);
                            }
                        }
                    }

                    let eof_edge = eof && !last_eof;
                    last_eof = eof;
                    is_playing = !paused && !eof;

                    let changed = eof_edge
                        || last_vo_configured != vo_configured
                        || last_playing != Some(is_playing)
                        || !last_time.is_finite()
                        || (current_time - last_time).abs() >= 0.04
                        || !last_duration.is_finite()
                        || (duration - last_duration).abs() >= 0.01;

                    if changed {
                        last_time = current_time;
                        last_duration = duration;
                        last_playing = Some(is_playing);
                        last_vo_configured = vo_configured;
                        state_to_emit = Some(MpvPlaybackState {
                            current_time,
                            duration,
                            is_playing,
                            eof_reached: eof_edge,
                            vo_configured,
                        });
                    }
                }

                let is_stopping = poller_wake
                    .state
                    .lock()
                    .map(|s| s.stop)
                    .unwrap_or(true);
                if !is_stopping {
                    for message in errors_to_emit {
                        let _ = poller_app.emit(
                            "mpv://error",
                            MpvErrorPayload {
                                message,
                                source: "mpv".to_string(),
                            },
                        );
                    }
                }

                if let Some(state) = state_to_emit {
                    let _ = poller_app.emit("mpv://state", state);
                }

                if vo_configured {
                    vo_wait_ticks = 0;
                }

                if let Ok(mut sig) = poller_wake.state.lock() {
                    sig.playing = is_playing;
                    let keep_polling_vo = !vo_configured && vo_wait_ticks < 60;
                    if !sig.stop
                        && sig.active_media
                        && (sig.playing || keep_polling_vo)
                        && !sig.force_poll
                    {
                        // Poll every ~16ms briefly while waiting for the first VO frame, then 120ms.
                        let wait_ms = if keep_polling_vo {
                            vo_wait_ticks += 1;
                            16
                        } else {
                            120
                        };
                        let _ = poller_wake
                            .cvar
                            .wait_timeout(sig, Duration::from_millis(wait_ms));
                    }
                }
            }
        });

        *guard = Some(MpvController {
            mpv: mpv_arc,
            surface,
            wake,
            poller_handle: Some(poller_handle),
            active_video,
        });
        self.has_controller.store(true, Ordering::Release);
        Ok(())
    }

    pub fn resize_if_active(&self, width: u32, height: u32) {
        if !self.has_controller.load(Ordering::Acquire) {
            return;
        }
        if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
        {
            let visible = ctrl.active_video.load(Ordering::Acquire);
            ctrl.surface.resize(width, height, visible);
        }
    }

    pub fn stop_and_clear(&self, window: &WebviewWindow) {
        let taken = if self.has_controller.load(Ordering::Acquire) {
            self.controller.lock().ok().and_then(|mut g| {
                self.has_controller.store(false, Ordering::Release);
                g.take()
            })
        } else {
            None
        };

        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        if let Some(mut ctrl) = taken {
            ctrl.active_video.store(false, Ordering::Release);
            ctrl.wake.request_stop();
            let detached_surface = ctrl.surface.begin_detach();
            force_redraw_window(window);

            let poller_handle = ctrl.poller_handle.take();
            let mpv_arc = ctrl.mpv;
            let win_clone = window.clone();

            let shutdown_thread = std::thread::spawn(move || {
                if let Some(h) = poller_handle {
                    let _ = h.join();
                }
                if let Ok(mpv) = mpv_arc.lock() {
                    let _ = mpv.command("quit", &[]);
                }
                drop(mpv_arc);
                detached_surface.destroy_after_mpv_exit(&win_clone);
            });

            let prev = self
                .pending_shutdown
                .lock()
                .ok()
                .and_then(|mut pending| pending.replace(shutdown_thread));
            if let Some(h) = prev {
                let _ = h.join();
            }
        }
    }

    pub fn sync_window(&self, window: &WebviewWindow) {
        if !self.has_controller.load(Ordering::Acquire) {
            return;
        }
        if let Ok(guard) = self.controller.lock()
            && let Some(ctrl) = guard.as_ref()
        {
            let active_video = ctrl.active_video.load(Ordering::Acquire);
            if active_video {
                ctrl.surface.set_visible(true);
                if let Err(e) = window.set_background_color(Some(VELOX_TRANSPARENT_BG)) {
                    let _ = window.emit(
                        "mpv://error",
                        MpvErrorPayload {
                            message: format!(
                                "No se pudo habilitar transparencia de ventana para el video: {e}"
                            ),
                            source: "window".to_string(),
                        },
                    );
                }
                force_redraw_window(window);
            } else {
                let _ = window.set_background_color(Some(VELOX_IDLE_BG));
                force_redraw_window(window);
                ctrl.surface.set_visible(false);
            }
        }
    }
}

#[tauri::command]
pub fn mpv_is_available(app: AppHandle) -> bool {
    mpv_dyn::is_dll_present(&app)
}

#[tauri::command]
pub fn mpv_init(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, MpvState>,
) -> Result<(), String> {
    state.ensure_controller(&app, &window)
}

#[tauri::command]
pub fn mpv_resize(width: u32, height: u32, state: State<'_, MpvState>) -> Result<(), String> {
    state.resize_if_active(width, height);
    Ok(())
}

#[tauri::command]
pub fn mpv_load(
    path: String,
    is_video: Option<bool>,
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, MpvState>,
) -> Result<(), String> {
    if !path.contains("://") && !std::path::Path::new(&path).is_file() {
        return Err(format!("File not found: {path}"));
    }

    state.ensure_controller(&app, &window)?;

    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let ctrl = guard.as_ref().ok_or("libmpv not initialized")?;

    let video_mode = is_video.unwrap_or(true);
    ctrl.active_video.store(video_mode, Ordering::Release);

    if video_mode {
        ctrl.surface.set_visible(true);
        if let Err(e) = window.set_background_color(Some(VELOX_TRANSPARENT_BG)) {
            let _ = app.emit(
                "mpv://error",
                MpvErrorPayload {
                    message: format!(
                        "No se pudo habilitar transparencia de ventana para el video: {e}"
                    ),
                    source: "window".to_string(),
                },
            );
        }
        force_redraw_window(&window);
    } else {
        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        force_redraw_window(&window);
        ctrl.surface.set_visible(false);
    }

    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let load_res = mpv
        .command("loadfile", &[&path, "replace"])
        .and_then(|_| mpv.set_property_bool("pause", false));
    if let Err(e) = load_res {
        ctrl.active_video.store(false, Ordering::Release);
        let _ = window.set_background_color(Some(VELOX_IDLE_BG));
        force_redraw_window(&window);
        ctrl.surface.set_visible(false);
        return Err(format!("Error al cargar en libmpv: {e}"));
    }

    ctrl.wake.update(|s| {
        s.active_media = true;
        s.playing = true;
        s.force_poll = true;
    });
    Ok(())
}

#[tauri::command]
pub fn mpv_play_pause(play: Option<bool>, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    match play {
        Some(p) => {
            if p && mpv.get_property_bool("eof-reached").unwrap_or(false) {
                let _ = mpv.command("seek", &["0", "absolute"]);
            }
            mpv.set_property_bool("pause", !p)?;
            ctrl.wake.request_poll(Some(p));
            Ok(())
        }
        None => {
            let paused = mpv.get_property_bool("pause").unwrap_or(true);
            let eof = mpv.get_property_bool("eof-reached").unwrap_or(false);
            if eof {
                let _ = mpv.command("seek", &["0", "absolute"]);
                mpv.set_property_bool("pause", false)?;
                ctrl.wake.request_poll(Some(true));
                return Ok(());
            }
            mpv.command("cycle", &["pause"])?;
            ctrl.wake.request_poll(Some(paused));
            Ok(())
        }
    }
}

#[tauri::command]
pub fn mpv_seek(seconds: f64, relative: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let mode = if relative { "relative" } else { "absolute" };
    let sec_str = format!("{seconds:.3}");
    mpv.command("seek", &[&sec_str, mode])
        .map_err(|e| e.to_string())?;
    ctrl.wake.request_poll(None);
    Ok(())
}

#[tauri::command]
pub fn mpv_frame_step(forward: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let cmd = if forward {
        "frame-step"
    } else {
        "frame-back-step"
    };
    mpv.command(cmd, &[]).map_err(|e| e.to_string())?;
    ctrl.wake.request_poll(Some(false));
    Ok(())
}

#[tauri::command]
pub fn mpv_set_volume(volume: f64, muted: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let vol_pct = (volume.clamp(0.0, 1.0) * 100.0).round();
    mpv.set_property_f64("volume", vol_pct)?;
    mpv.set_property_bool("mute", muted)
}

#[tauri::command]
pub fn mpv_set_speed(speed: f64, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    mpv.set_property_f64("speed", speed.clamp(0.25, 4.0))
}

#[tauri::command]
pub fn mpv_set_loop(looping: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    let val = if looping { "inf" } else { "no" };
    mpv.set_property_str("loop-file", val)
}

#[tauri::command]
pub fn mpv_set_compressor(enabled: bool, state: State<'_, MpvState>) -> Result<(), String> {
    if !state.has_controller.load(Ordering::Acquire) {
        return Ok(());
    }
    let guard = state.controller.lock().map_err(|e| e.to_string())?;
    let Some(ctrl) = guard.as_ref() else {
        return Ok(());
    };
    let mpv = ctrl.mpv.lock().map_err(|e| e.to_string())?;
    if !enabled {
        return mpv.set_property_str("af", "");
    }
    if mpv.set_property_str("af", MPV_0DB_FILTER).is_ok() {
        return Ok(());
    }
    if mpv.set_property_str("af", MPV_FALLBACK_FILTER).is_ok() {
        return Ok(());
    }
    let _ = mpv.set_property_str("af", "");
    Err("Failed to initialize libmpv audio stabilizer filter".to_string())
}

#[tauri::command]
pub fn mpv_stop(window: WebviewWindow, state: State<'_, MpvState>) -> Result<(), String> {
    state.stop_and_clear(&window);
    Ok(())
}
