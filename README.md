# Velox Player

Ultra-fast, minimal Windows audio & video player built with **Tauri v2**, **Preact**, **Tailwind CSS v4**, and **libmpv**.

## Key Capabilities

- **Ultra-Lightweight Native Playback (`WebView2` + optional `libmpv-2.dll`)**: Zero bundled FFmpeg or `libmpv` DLLs inside the installer. Audio and WebView2-supported video (MP4/H.264/AAC, WebM/VP9/Opus, FLAC, MP3, WAV, etc.) play instantly via native WebView2 hardware acceleration. If an external `libmpv-2.dll` is present (via `MPV_LIBRARY_PATH`, alongside the executable, in `%LOCALAPPDATA%\com.veloxplayer.app\velox-mpv\`, or on `PATH`), Velox dynamically loads it on demand for extended formats (MKV, HEVC, AVI, etc.).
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

# Run Windows desktop app (no bundled libmpv-2.dll or mpv.lib required; optional at runtime)
pnpm tauri dev

# Build production Windows installers (.exe & .msi)
pnpm tauri build
```

On Windows CI (`.github/workflows/build.yml`), the workflow builds a pure, minimal Tauri binary without downloading or bundling `libmpv-2.dll` or FFmpeg. Installers stay compact (~3–5 MB), and startup never loads external media DLLs unless an optional `libmpv-2.dll` is installed by the user.
