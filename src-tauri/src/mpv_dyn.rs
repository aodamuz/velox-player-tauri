use std::ffi::{CStr, CString, c_char, c_double, c_int, c_void};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};
use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

const MPV_LIB_FILENAME: &str = "libmpv-2.dll";
const MPV_CACHE_DIR: &str = "velox-mpv";

// Exact enum values from libmpv `include/mpv/client.h` (API v2).
const MPV_FORMAT_FLAG: c_int = 3;
const MPV_FORMAT_INT64: c_int = 4;
const MPV_FORMAT_DOUBLE: c_int = 5;
const MPV_EVENT_NONE: c_int = 0;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_END_FILE_REASON_ERROR: c_int = 4;

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventEndFile {
    reason: c_int,
    error: c_int,
}

type MpvCreateFn = unsafe extern "C" fn() -> *mut c_void;
type MpvInitializeFn = unsafe extern "C" fn(ctx: *mut c_void) -> c_int;
type MpvTerminateDestroyFn = unsafe extern "C" fn(ctx: *mut c_void);
type MpvSetOptionFn = unsafe extern "C" fn(
    ctx: *mut c_void,
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
) -> c_int;
type MpvSetOptionStringFn =
    unsafe extern "C" fn(ctx: *mut c_void, name: *const c_char, data: *const c_char) -> c_int;
type MpvCommandFn = unsafe extern "C" fn(ctx: *mut c_void, args: *const *const c_char) -> c_int;
type MpvSetPropertyFn = unsafe extern "C" fn(
    ctx: *mut c_void,
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
) -> c_int;
type MpvSetPropertyStringFn =
    unsafe extern "C" fn(ctx: *mut c_void, name: *const c_char, data: *const c_char) -> c_int;
type MpvGetPropertyFn = unsafe extern "C" fn(
    ctx: *mut c_void,
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
) -> c_int;
type MpvWaitEventFn = unsafe extern "C" fn(ctx: *mut c_void, timeout: c_double) -> *mut MpvEvent;
type MpvErrorStringFn = unsafe extern "C" fn(error: c_int) -> *const c_char;

struct DynMpvLib {
    // Module handle is intentionally kept loaded for process lifetime once lazily opened
    // so background teardown threads can safely call `mpv_terminate_destroy`.
    _module: isize,
    mpv_create: MpvCreateFn,
    mpv_initialize: MpvInitializeFn,
    mpv_terminate_destroy: MpvTerminateDestroyFn,
    mpv_set_option: MpvSetOptionFn,
    mpv_set_option_string: MpvSetOptionStringFn,
    mpv_command: MpvCommandFn,
    mpv_set_property: MpvSetPropertyFn,
    mpv_set_property_string: MpvSetPropertyStringFn,
    mpv_get_property: MpvGetPropertyFn,
    mpv_wait_event: MpvWaitEventFn,
    mpv_error_string: MpvErrorStringFn,
}

static LOADED_LIB: OnceLock<Result<DynMpvLib, String>> = OnceLock::new();

macro_rules! load_sym {
    ($module:expr, $name:literal, $ty:ty) => {{
        let sym = unsafe { GetProcAddress($module, concat!($name, "\0").as_ptr()) }
            .ok_or_else(|| format!("Missing libmpv symbol: {}", $name))?;
        unsafe { std::mem::transmute::<unsafe extern "system" fn() -> isize, $ty>(sym) }
    }};
}

/// Checks if an external `libmpv-2.dll` is present without loading it into memory.
pub fn find_libmpv_dll(app: Option<&AppHandle>) -> Option<PathBuf> {
    if let Some(raw) = std::env::var_os("MPV_LIBRARY_PATH") {
        let path = PathBuf::from(raw);
        if path.is_file() {
            return Some(path);
        }
        let candidate = path.join(MPV_LIB_FILENAME);
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        let beside = dir.join(MPV_LIB_FILENAME);
        if beside.is_file() {
            return Some(beside);
        }
    }

    if let Some(app_handle) = app
        && let Ok(base) = app_handle.path().app_local_data_dir()
    {
        let cached = base.join(MPV_CACHE_DIR).join(MPV_LIB_FILENAME);
        if cached.is_file() {
            return Some(cached);
        }
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(MPV_LIB_FILENAME);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

pub fn is_dll_present(app: &AppHandle) -> bool {
    find_libmpv_dll(Some(app)).is_some()
}

fn load_lib_from_path(path: &Path) -> Result<DynMpvLib, String> {
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let module = unsafe { LoadLibraryW(wide.as_ptr()) };
    if module.is_null() {
        let err = std::io::Error::last_os_error();
        return Err(format!(
            "Failed to load {} ({}): {err}",
            MPV_LIB_FILENAME,
            path.display()
        ));
    }

    Ok(DynMpvLib {
        _module: module as isize,
        mpv_create: load_sym!(module, "mpv_create", MpvCreateFn),
        mpv_initialize: load_sym!(module, "mpv_initialize", MpvInitializeFn),
        mpv_terminate_destroy: load_sym!(module, "mpv_terminate_destroy", MpvTerminateDestroyFn),
        mpv_set_option: load_sym!(module, "mpv_set_option", MpvSetOptionFn),
        mpv_set_option_string: load_sym!(module, "mpv_set_option_string", MpvSetOptionStringFn),
        mpv_command: load_sym!(module, "mpv_command", MpvCommandFn),
        mpv_set_property: load_sym!(module, "mpv_set_property", MpvSetPropertyFn),
        mpv_set_property_string: load_sym!(
            module,
            "mpv_set_property_string",
            MpvSetPropertyStringFn
        ),
        mpv_get_property: load_sym!(module, "mpv_get_property", MpvGetPropertyFn),
        mpv_wait_event: load_sym!(module, "mpv_wait_event", MpvWaitEventFn),
        mpv_error_string: load_sym!(module, "mpv_error_string", MpvErrorStringFn),
    })
}

fn ensure_lib(app: &AppHandle) -> Result<&'static DynMpvLib, String> {
    if let Some(cached) = LOADED_LIB.get() {
        return cached.as_ref().map_err(Clone::clone);
    }
    let dll_path = find_libmpv_dll(Some(app)).ok_or_else(|| {
        format!(
            "{MPV_LIB_FILENAME} not found (optional external 4K60 video engine)"
        )
    })?;
    LOADED_LIB
        .get_or_init(|| load_lib_from_path(&dll_path))
        .as_ref()
        .map_err(Clone::clone)
}

pub struct DynMpv {
    lib: &'static DynMpvLib,
    ctx: *mut c_void,
}

// libmpv client handles are thread-safe by API contract; Velox also guards access with a Mutex.
unsafe impl Send for DynMpv {}

impl DynMpv {
    pub fn with_initializer<F>(app: &AppHandle, init: F) -> Result<Self, String>
    where
        F: FnOnce(&DynMpvInitializer<'_>) -> Result<(), String>,
    {
        let lib = ensure_lib(app)?;
        let ctx = unsafe { (lib.mpv_create)() };
        if ctx.is_null() {
            return Err("mpv_create returned null".to_string());
        }

        let handle = Self { lib, ctx };
        let initializer = DynMpvInitializer { mpv: &handle };
        init(&initializer)?;

        let status = unsafe { (handle.lib.mpv_initialize)(handle.ctx) };
        if status < 0 {
            return Err(handle.error_string(status));
        }

        Ok(handle)
    }

    fn error_string(&self, status: c_int) -> String {
        let ptr = unsafe { (self.lib.mpv_error_string)(status) };
        if ptr.is_null() {
            return format!("mpv error {status}");
        }
        unsafe { CStr::from_ptr(ptr) }
            .to_string_lossy()
            .into_owned()
    }

    fn check(&self, status: c_int) -> Result<(), String> {
        if status < 0 {
            Err(self.error_string(status))
        } else {
            Ok(())
        }
    }

    pub fn command(&self, name: &str, args: &[&str]) -> Result<(), String> {
        let mut cstrings = Vec::with_capacity(args.len() + 1);
        cstrings.push(CString::new(name).map_err(|e| e.to_string())?);
        for arg in args {
            cstrings.push(CString::new(*arg).map_err(|e| e.to_string())?);
        }
        let mut ptrs: Vec<*const c_char> = cstrings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(null());
        let status = unsafe { (self.lib.mpv_command)(self.ctx, ptrs.as_ptr()) };
        self.check(status)
    }

    pub fn set_property_bool(&self, name: &str, value: bool) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let mut flag: c_int = if value { 1 } else { 0 };
        let status = unsafe {
            (self.lib.mpv_set_property)(
                self.ctx,
                c_name.as_ptr(),
                MPV_FORMAT_FLAG,
                (&mut flag as *mut c_int).cast::<c_void>(),
            )
        };
        self.check(status)
    }

    pub fn set_property_f64(&self, name: &str, value: f64) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let mut val: c_double = value;
        let status = unsafe {
            (self.lib.mpv_set_property)(
                self.ctx,
                c_name.as_ptr(),
                MPV_FORMAT_DOUBLE,
                (&mut val as *mut c_double).cast::<c_void>(),
            )
        };
        self.check(status)
    }

    pub fn set_property_str(&self, name: &str, value: &str) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let c_val = CString::new(value).map_err(|e| e.to_string())?;
        let status =
            unsafe { (self.lib.mpv_set_property_string)(self.ctx, c_name.as_ptr(), c_val.as_ptr()) };
        self.check(status)
    }

    pub fn get_property_bool(&self, name: &str) -> Result<bool, String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let mut flag: c_int = 0;
        let status = unsafe {
            (self.lib.mpv_get_property)(
                self.ctx,
                c_name.as_ptr(),
                MPV_FORMAT_FLAG,
                (&mut flag as *mut c_int).cast::<c_void>(),
            )
        };
        self.check(status)?;
        Ok(flag != 0)
    }

    pub fn get_property_f64(&self, name: &str) -> Result<f64, String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let mut val: c_double = 0.0;
        let status = unsafe {
            (self.lib.mpv_get_property)(
                self.ctx,
                c_name.as_ptr(),
                MPV_FORMAT_DOUBLE,
                (&mut val as *mut c_double).cast::<c_void>(),
            )
        };
        self.check(status)?;
        Ok(val)
    }

    pub fn wait_event(&self, timeout: f64) -> Option<Result<c_int, String>> {
        let ev_ptr = unsafe { (self.lib.mpv_wait_event)(self.ctx, timeout) };
        if ev_ptr.is_null() {
            return None;
        }
        let ev = unsafe { &*ev_ptr };
        if ev.event_id == MPV_EVENT_NONE {
            return None;
        }
        if ev.event_id == MPV_EVENT_END_FILE && !ev.data.is_null() {
            let end_file = unsafe { &*(ev.data.cast::<MpvEventEndFile>()) };
            if end_file.reason == MPV_END_FILE_REASON_ERROR && end_file.error < 0 {
                return Some(Err(self.error_string(end_file.error)));
            }
        }
        if ev.error < 0 {
            Some(Err(self.error_string(ev.error)))
        } else {
            Some(Ok(ev.event_id))
        }
    }
}

impl Drop for DynMpv {
    fn drop(&mut self) {
        if !self.ctx.is_null() {
            unsafe { (self.lib.mpv_terminate_destroy)(self.ctx) };
            self.ctx = null_mut();
        }
    }
}

pub struct DynMpvInitializer<'a> {
    mpv: &'a DynMpv,
}

impl DynMpvInitializer<'_> {
    pub fn set_option_i64(&self, name: &str, value: i64) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let mut val = value;
        let status = unsafe {
            (self.mpv.lib.mpv_set_option)(
                self.mpv.ctx,
                c_name.as_ptr(),
                MPV_FORMAT_INT64,
                (&mut val as *mut i64).cast::<c_void>(),
            )
        };
        self.mpv.check(status)
    }

    pub fn set_option_str(&self, name: &str, value: &str) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let c_val = CString::new(value).map_err(|e| e.to_string())?;
        let status = unsafe {
            (self.mpv.lib.mpv_set_option_string)(self.mpv.ctx, c_name.as_ptr(), c_val.as_ptr())
        };
        self.mpv.check(status)
    }
}
