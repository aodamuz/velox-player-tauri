#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cygpath -u "$(pwd)")"
OUT_DIR="${REPO_ROOT}/src-tauri/vendor/mpv/windows-x64"
BASE_TEMP="$(cygpath -u "${RUNNER_TEMP:-/tmp}")"
WORK_DIR="${BASE_TEMP}/velox-minimal-libmpv"
PREFIX="${WORK_DIR}/prefix"
PREFIX_MIXED="$(cygpath -m "${PREFIX}")"
SRC_DIR="${WORK_DIR}/src"

FFMPEG_VER="7.1.1"
LIBPLACEBO_VER="v7.349.0"
MPV_VER="v0.39.0"

mkdir -p "${OUT_DIR}" "${PREFIX}" "${SRC_DIR}"

echo "==> Installing minimal MSYS2 MINGW64 build toolchain and static dependencies..."
pacman -S --needed --noconfirm \
  mingw-w64-x86_64-gcc \
  mingw-w64-x86_64-meson \
  mingw-w64-x86_64-ninja \
  mingw-w64-x86_64-pkgconf \
  mingw-w64-x86_64-nasm \
  mingw-w64-x86_64-libass \
  mingw-w64-x86_64-freetype \
  mingw-w64-x86_64-fribidi \
  mingw-w64-x86_64-harfbuzz \
  mingw-w64-x86_64-fontconfig \
  mingw-w64-x86_64-expat \
  mingw-w64-x86_64-zlib \
  mingw-w64-x86_64-bzip2 \
  mingw-w64-x86_64-libpng \
  mingw-w64-x86_64-brotli \
  mingw-w64-x86_64-graphite2 \
  mingw-w64-x86_64-glib2 \
  mingw-w64-x86_64-pcre2 \
  mingw-w64-x86_64-gettext-runtime \
  mingw-w64-x86_64-libunibreak \
  mingw-w64-x86_64-libiconv \
  mingw-w64-x86_64-libwinpthread-git \
  mingw-w64-x86_64-python-jinja \
  mingw-w64-x86_64-python-glad \
  mingw-w64-x86_64-fast_float \
  mingw-w64-x86_64-shaderc \
  mingw-w64-x86_64-spirv-cross \
  curl git tar xz make

unset MSYS2_ENV_CONV_EXCL || true
MINGW_PREFIX_UNIX="$(cygpath -u "${MINGW_PREFIX:-/mingw64}")"
MINGW_PREFIX_MIXED="$(cygpath -m "${MINGW_PREFIX_UNIX}")"
export PKG_CONFIG="${MINGW_PREFIX_MIXED}/bin/pkgconf.exe"
export PKG_CONFIG_PATH="${PREFIX}/lib/pkgconfig:${MINGW_PREFIX_UNIX}/lib/pkgconfig:${MINGW_PREFIX_UNIX}/share/pkgconfig"

normalize_pc_files() {
  local pc
  for pc in "${PREFIX}/lib/pkgconfig/"*.pc; do
    if [ -f "${pc}" ]; then
      sed -i "s|${PREFIX}|${PREFIX_MIXED}|g" "${pc}"
    fi
  done
}

has_meson_opt() {
  local opt="$1"
  grep -Eq "option\(['\"]${opt}['\"]" meson.options meson_options.txt 2>/dev/null
}

add_opt_if_exists() {
  local array_name="$1"
  local opt="$2"
  local val="$3"
  if has_meson_opt "${opt}"; then
    eval "${array_name}+=(\"-D${opt}=${val}\")"
  fi
}

echo "==> Building minimal static FFmpeg ${FFMPEG_VER}..."
cd "${SRC_DIR}"
curl -fsSL "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VER}.tar.xz" -o ffmpeg.tar.xz
rm -rf "ffmpeg-${FFMPEG_VER}"
tar -xf ffmpeg.tar.xz
cd "ffmpeg-${FFMPEG_VER}"

./configure \
  --prefix="${PREFIX}" \
  --arch=x86_64 \
  --target-os=mingw32 \
  --enable-static \
  --disable-shared \
  --pkg-config="${MINGW_PREFIX_UNIX}/bin/pkgconf.exe" \
  --pkg-config-flags="--static" \
  --extra-cflags="-O3 -ffunction-sections -fdata-sections" \
  --extra-ldflags="-Wl,--gc-sections" \
  --enable-gpl \
  --enable-version3 \
  --enable-zlib \
  --enable-d3d11va \
  --enable-dxva2 \
  --enable-w32threads \
  --disable-autodetect \
  --disable-programs \
  --disable-doc \
  --disable-debug \
  --disable-encoders \
  --disable-muxers \
  --disable-devices \
  --disable-avdevice \
  --disable-postproc \
  --disable-network \
  --disable-protocols \
  --enable-protocol=file \
  --disable-filters \
  --enable-filter=abuffer,abuffersink,buffer,buffersink,dynaudnorm,acompressor,alimiter,aresample,aformat,anull,format,null

make -j"$(nproc)"
make install
normalize_pc_files

echo "==> Building minimal static libplacebo ${LIBPLACEBO_VER} (D3D11 + OpenGL)..."
cd "${SRC_DIR}"
rm -rf "libplacebo-${LIBPLACEBO_VER}"
git clone --depth 1 --branch "${LIBPLACEBO_VER}" --recurse-submodules --shallow-submodules \
  "https://code.videolan.org/videolan/libplacebo.git" "libplacebo-${LIBPLACEBO_VER}"
cd "libplacebo-${LIBPLACEBO_VER}"

LP_OPTS=(
  --prefix="${PREFIX_MIXED}"
  --buildtype=release
  -Ddefault_library=static
  -Dprefer_static=true
  "-Dc_args=-O2 -ffunction-sections -fdata-sections"
  "-Dcpp_args=-O2 -ffunction-sections -fdata-sections"
)
add_opt_if_exists LP_OPTS opengl enabled
add_opt_if_exists LP_OPTS vulkan disabled
add_opt_if_exists LP_OPTS vk-proc-addr disabled
add_opt_if_exists LP_OPTS shaderc enabled
add_opt_if_exists LP_OPTS glslang disabled
add_opt_if_exists LP_OPTS d3d11 enabled
add_opt_if_exists LP_OPTS lcms disabled
add_opt_if_exists LP_OPTS dovi disabled
add_opt_if_exists LP_OPTS libdovi disabled
add_opt_if_exists LP_OPTS xxhash disabled
add_opt_if_exists LP_OPTS unwind disabled
add_opt_if_exists LP_OPTS demos false
add_opt_if_exists LP_OPTS tests false
add_opt_if_exists LP_OPTS bench false
add_opt_if_exists LP_OPTS fuzz false

meson setup build "${LP_OPTS[@]}"
ninja -C build
ninja -C build install
normalize_pc_files

echo "==> Verifying pkg-config resolution via ${PKG_CONFIG}..."
for mod in libavcodec libavformat libavutil libswscale libswresample libavfilter libplacebo libass shaderc spirv-cross-c-shared; do
  ver="$("${PKG_CONFIG}" --modversion "${mod}")"
  echo "  ${mod} ${ver}"
done

echo "==> Building minimal shared libmpv-2.dll (${MPV_VER})..."
cd "${SRC_DIR}"
curl -fsSL "https://github.com/mpv-player/mpv/archive/refs/tags/${MPV_VER}.tar.gz" -o mpv.tar.gz
rm -rf "mpv-${MPV_VER#v}"
tar -xf mpv.tar.gz
cd "mpv-${MPV_VER#v}"

# FFmpeg 7.1 removed AV_OPT_TYPE_CHANNEL_LAYOUT in favor of AV_OPT_TYPE_CHLAYOUT
sed -i 's/AV_OPT_TYPE_CHANNEL_LAYOUT/AV_OPT_TYPE_CHLAYOUT/g' filters/f_lavfi.c

# Static libplacebo and libgraphite2 contain C++ object files; enable cpp at project()
# and link libmpv with g++ so -static-libstdc++ and -static-libgcc resolve symbols
# after all static archives.
PYTHON_BIN="$(command -v python3 || command -v python)"
"${PYTHON_BIN}" - <<'PY'
from pathlib import Path
import re

p = Path("meson.build")
txt = p.read_text(encoding="utf-8")

proj_pattern = r"(project\(\s*'mpv'\s*,\s*)'c'(\s*,)"
txt, n_proj = re.subn(proj_pattern, r"\1['c', 'cpp']\2", txt, count=1)
assert n_proj == 1, "Could not add 'cpp' to project('mpv', ...) in meson.build"

lib_pattern = r"^([ \t]*)(libmpv\s*=\s*(?:shared_)?library\(\s*'mpv'\s*,\s*sources\s*,)"
m = re.search(lib_pattern, txt, flags=re.MULTILINE)
assert m, "Could not locate libmpv library('mpv', sources, ...) target in meson.build"

indent = m.group(1)
replacement = f"{m.group(0)}\n{indent}    link_language: 'cpp',"
txt, n_lib = re.subn(lib_pattern, replacement, txt, count=1, flags=re.MULTILINE)
assert n_lib == 1, "Expected exactly one libmpv target replacement in meson.build"

p.write_text(txt, encoding="utf-8")
PY

MPV_OPTS=(
  --prefix="${PREFIX_MIXED}"
  --buildtype=release
  -Dprefer_static=true
  -Dc_std=gnu17
  "-Dc_args=-O2 -ffunction-sections -fdata-sections"
  "-Dcpp_args=-O2 -ffunction-sections -fdata-sections"
  "-Dc_link_args=-static-libgcc -static-libstdc++ -Wl,--gc-sections -Wl,-Bstatic,-lwinpthread,-Bdynamic"
  "-Dcpp_link_args=-static-libgcc -static-libstdc++ -Wl,--gc-sections -Wl,-Bstatic,-lwinpthread,-Bdynamic"
)
add_opt_if_exists MPV_OPTS libmpv true
add_opt_if_exists MPV_OPTS cplayer false
add_opt_if_exists MPV_OPTS tests false
add_opt_if_exists MPV_OPTS fuzzers false
add_opt_if_exists MPV_OPTS build-date false
add_opt_if_exists MPV_OPTS manpage-build disabled
add_opt_if_exists MPV_OPTS html-build disabled
add_opt_if_exists MPV_OPTS pdf-build disabled
add_opt_if_exists MPV_OPTS lua disabled
add_opt_if_exists MPV_OPTS javascript disabled
add_opt_if_exists MPV_OPTS cdda disabled
add_opt_if_exists MPV_OPTS dvdnav disabled
add_opt_if_exists MPV_OPTS libbluray disabled
add_opt_if_exists MPV_OPTS libarchive disabled
add_opt_if_exists MPV_OPTS rubberband disabled
add_opt_if_exists MPV_OPTS zimg disabled
add_opt_if_exists MPV_OPTS vapoursynth disabled
add_opt_if_exists MPV_OPTS uchardet disabled
add_opt_if_exists MPV_OPTS lcms2 disabled
add_opt_if_exists MPV_OPTS shaderc enabled
add_opt_if_exists MPV_OPTS spirv-cross enabled
add_opt_if_exists MPV_OPTS vulkan disabled
add_opt_if_exists MPV_OPTS d3d11 enabled
add_opt_if_exists MPV_OPTS direct3d enabled
add_opt_if_exists MPV_OPTS egl-angle disabled
add_opt_if_exists MPV_OPTS egl-angle-win32 disabled
add_opt_if_exists MPV_OPTS gl enabled
add_opt_if_exists MPV_OPTS gl-win32 enabled
add_opt_if_exists MPV_OPTS wasapi enabled
add_opt_if_exists MPV_OPTS openal disabled
add_opt_if_exists MPV_OPTS sdl2-audio disabled
add_opt_if_exists MPV_OPTS sdl2-video disabled
add_opt_if_exists MPV_OPTS sdl2-gamepad disabled
add_opt_if_exists MPV_OPTS win32-threads enabled
add_opt_if_exists MPV_OPTS win32-smtc disabled

meson setup build "${MPV_OPTS[@]}"
ninja -C build
ninja -C build install

BUILT_DLL=""
for candidate in "${PREFIX}/bin/libmpv-2.dll" "${SRC_DIR}/mpv-${MPV_VER#v}/build/libmpv-2.dll"; do
  if [ -f "${candidate}" ]; then
    BUILT_DLL="${candidate}"
    break
  fi
done

if [ -z "${BUILT_DLL}" ]; then
  echo "ERROR: libmpv-2.dll was not produced" >&2
  exit 1
fi

rm -f "${OUT_DIR}/"*.dll
cp "${BUILT_DLL}" "${OUT_DIR}/libmpv-2.dll"
strip --strip-unneeded "${OUT_DIR}/libmpv-2.dll"

copy_mingw_deps() {
  local target="$1"
  local dll_name
  while IFS= read -r dll_name; do
    [ -z "${dll_name}" ] && continue
    local candidate="${MINGW_PREFIX_UNIX}/bin/${dll_name}"
    if [ -f "${candidate}" ] && [ ! -f "${OUT_DIR}/${dll_name}" ]; then
      echo "  Bundling transitive MSYS2 runtime DLL: ${dll_name}"
      cp "${candidate}" "${OUT_DIR}/${dll_name}"
      strip --strip-unneeded "${OUT_DIR}/${dll_name}" || true
      copy_mingw_deps "${OUT_DIR}/${dll_name}"
    fi
  done < <(objdump -p "${target}" | sed -n 's/^[[:space:]]*DLL Name:[[:space:]]*\(.*\)/\1/p' | tr -d '\r')
}
copy_mingw_deps "${OUT_DIR}/libmpv-2.dll"

echo "==> Minimal libmpv-2.dll size:"
ls -lh "${OUT_DIR}/"*.dll
echo "==> Runtime DLL imports:"
objdump -p "${OUT_DIR}/libmpv-2.dll" | grep "DLL Name:" || true
