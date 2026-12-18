# Velox Player

Ultra-fast, minimal Windows audio & video player built with **Tauri v2**, **Preact**, **Tailwind CSS v4**, and **libmpv**.

## Key Capabilities

- **Hardware-Accelerated Engine (`libmpv` + Web fallback)**: Uses `libmpv-2.dll` (`vo=gpu`, `gpu-api=d3d11,opengl`, `hwdec=auto-safe`) on Windows for low-overhead decoding of MP4, MKV, WebM, MOV, AVI, FLAC, Opus, MP3, and more, with HTML5 + Web Audio fallback for web playback.
- **Transparent 0 dB Smart Audio Compressor**: Broadband dynamic loudness normalizer + brickwall limiter (`dynaudnorm` + `alimiter` in `libmpv` / `DynamicsCompressorNode` in Web Audio) that boosts quiet tracks to a clean ceiling without coloring EQ or stereo balance.
- **Zero-Overhead Preact UI**: Minimal Vite 8 + Oxc/Rolldown frontend bundle with DOM-ref 60fps audio equalizer (`scaleY` compositor transforms), zero-rerender seek tooltip, and persisted local playback state & Recent Files history drawer.
- **System Tray & Single Instance**: Windows tray integration with optional background autostart, single-instance file routing, and Windows installers (`.exe` via NSIS and `.msi` via WiX).

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` / `K` | Play / Pause |
| `Left` / `Right` | Seek -5s / +5s |
| `Ctrl + Left` / `Right` | Seek -10s / +10s |
| `Shift + Left` / `Right` | Seek -30s / +30s |
| `Ctrl + Shift + Left` / `Right` | Seek -60s / +60s |
| `J` / `L` | Seek -10s / +10s |
| `,` / `.` | Step Backward / Forward 1 Frame |
| `Up` / `Down` | Volume +5% / -5% |
| `M` | Mute / Unmute |
| `C` | Toggle Smart 0 dB Broadband Compressor |
| `H` | Toggle Recent Files History Drawer |
| `F` / `F11` / `Alt+Enter` | Toggle Fullscreen |
| `Esc` | Exit Fullscreen |
| `[` / `]` | Speed -0.25x / +0.25x |
| `Backspace` | Reset Speed to 1.0x |
| `N` / `PageDown` | Next File in Folder |
| `P` / `PageUp` | Previous File in Folder |
| `R` | Toggle Loop / Repeat |
| `T` | Toggle Always on Top |
| `O` / `Ctrl+O` | Open File Dialog |
| `0` – `9` | Jump to 0% – 90% |
| `Q` / `Ctrl+Q` | Quit / Reset |

## Development & Build (Windows)

Package manager: **pnpm**

```bash
# Install dependencies
pnpm install

# Run frontend in browser (Vite dev server)
pnpm dev

# Run Windows desktop app (requires Rust MSVC 1.92+, libmpv-2.dll & mpv.lib in src-tauri/vendor/mpv/windows-x64 or LIBMPV_DIR)
pnpm tauri dev

# Build production Windows installers (.exe & .msi)
pnpm tauri build
```

On Windows CI (`.github/workflows/build.yml`), the workflow downloads and caches the latest `mpv-dev-x86_64` archive from `shinchiro/mpv-winbuild-cmake`, extracts `libmpv-2.dll`, generates the MSVC `mpv.lib` import library with `dumpbin` + `lib`, and bundles `libmpv-2.dll` directly alongside the app.
