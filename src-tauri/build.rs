fn main() {
    #[cfg(target_os = "windows")]
    {
        if let Ok(lib_dir) = std::env::var("LIBMPV_DIR") {
            println!("cargo:rustc-link-search=native={lib_dir}");
        } else if let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") {
            let vendor_dir = std::path::Path::new(&manifest_dir)
                .join("vendor")
                .join("mpv")
                .join("windows-x64");
            if vendor_dir.exists() {
                println!("cargo:rustc-link-search=native={}", vendor_dir.display());
            }
        }
    }

    tauri_build::build();
}
