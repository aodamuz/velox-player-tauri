use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=LIBMPV_DIR");

    let libmpv_dir = std::env::var_os("LIBMPV_DIR")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("CARGO_MANIFEST_DIR").map(|dir| {
                PathBuf::from(dir)
                    .join("vendor")
                    .join("mpv")
                    .join("windows-x64")
            })
        });

    if let Some(dir) = libmpv_dir {
        if dir.exists() {
            println!("cargo:rustc-link-search=native={}", dir.display());
            if !dir.join("mpv.lib").exists() {
                println!(
                    "cargo:warning=mpv.lib not found in {}; Windows MSVC linking against libmpv2 may fail",
                    dir.display()
                );
            }
        } else {
            println!(
                "cargo:warning=libmpv directory {} does not exist; set LIBMPV_DIR to the folder containing mpv.lib and libmpv-2.dll",
                dir.display()
            );
        }
    }

    tauri_build::build();
}
