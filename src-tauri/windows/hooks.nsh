; Velox Player — NSIS installer & uninstaller hooks (Tauri v2)
; 1. Registers Velox Player in Windows "Open with" & Default Apps (HKCU, zero admin required).
; 2. Writes temporary .ps1 scripts into $PLUGINSDIR to bypass NSIS_MAX_STRLEN (1024 chars).
; 3. Avoids PowerShell 5.1 NativeCommandError when curl.exe/7z/tar write to stderr.
; 4. Zero libmpv-2.dll or ffmpeg.exe bytes are bundled inside the installer.

!macro VELOX_REGISTER_EXT EXT
  WriteRegStr HKCU "Software\Classes\.${EXT}\OpenWithProgids" "VeloxPlayer.Media" ""
  WriteRegStr HKCU "Software\Classes\Applications\velox-player.exe\SupportedTypes" ".${EXT}" ""
  WriteRegStr HKCU "Software\VeloxPlayer\Capabilities\FileAssociations" ".${EXT}" "VeloxPlayer.Media"
!macroend

!macro VELOX_UNREGISTER_EXT EXT
  DeleteRegValue HKCU "Software\Classes\.${EXT}\OpenWithProgids" "VeloxPlayer.Media"
!macroend

!macro VELOX_REGISTER_FILE_ASSOCIATIONS
  ; ProgID handler
  WriteRegStr HKCU "Software\Classes\VeloxPlayer.Media" "" "Archivo multimedia de Velox Player"
  WriteRegStr HKCU "Software\Classes\VeloxPlayer.Media\DefaultIcon" "" "$INSTDIR\velox-player.exe,0"
  WriteRegStr HKCU "Software\Classes\VeloxPlayer.Media\shell\open\command" "" '"$INSTDIR\velox-player.exe" "%1"'

  ; Applications entry for Windows 10/11 "Open with" menu
  WriteRegStr HKCU "Software\Classes\Applications\velox-player.exe" "FriendlyAppName" "Velox Player"
  WriteRegStr HKCU "Software\Classes\Applications\velox-player.exe\DefaultIcon" "" "$INSTDIR\velox-player.exe,0"
  WriteRegStr HKCU "Software\Classes\Applications\velox-player.exe\shell\open\command" "" '"$INSTDIR\velox-player.exe" "%1"'

  ; Capabilities entry for Windows 10/11 Default Apps settings
  WriteRegStr HKCU "Software\VeloxPlayer\Capabilities" "ApplicationName" "Velox Player"
  WriteRegStr HKCU "Software\VeloxPlayer\Capabilities" "ApplicationDescription" "Reproductor ligero de audio y video 4K60 para Windows"
  WriteRegStr HKCU "Software\VeloxPlayer\Capabilities" "ApplicationIcon" "$INSTDIR\velox-player.exe,0"

  ; Video extensions
  !insertmacro VELOX_REGISTER_EXT "mp4"
  !insertmacro VELOX_REGISTER_EXT "m4v"
  !insertmacro VELOX_REGISTER_EXT "mkv"
  !insertmacro VELOX_REGISTER_EXT "webm"
  !insertmacro VELOX_REGISTER_EXT "mov"
  !insertmacro VELOX_REGISTER_EXT "avi"
  !insertmacro VELOX_REGISTER_EXT "wmv"
  !insertmacro VELOX_REGISTER_EXT "ogv"
  !insertmacro VELOX_REGISTER_EXT "3gp"
  !insertmacro VELOX_REGISTER_EXT "mpeg"
  !insertmacro VELOX_REGISTER_EXT "mpg"
  !insertmacro VELOX_REGISTER_EXT "ts"
  !insertmacro VELOX_REGISTER_EXT "flv"

  ; Audio extensions
  !insertmacro VELOX_REGISTER_EXT "mp3"
  !insertmacro VELOX_REGISTER_EXT "flac"
  !insertmacro VELOX_REGISTER_EXT "wav"
  !insertmacro VELOX_REGISTER_EXT "aac"
  !insertmacro VELOX_REGISTER_EXT "m4a"
  !insertmacro VELOX_REGISTER_EXT "ogg"
  !insertmacro VELOX_REGISTER_EXT "opus"
  !insertmacro VELOX_REGISTER_EXT "wma"
  !insertmacro VELOX_REGISTER_EXT "alac"
  !insertmacro VELOX_REGISTER_EXT "weba"

  ; Expose in Windows Default Apps
  WriteRegStr HKCU "Software\RegisteredApplications" "Velox Player" "Software\VeloxPlayer\Capabilities"

  ; Notify Explorer immediately (SHCNE_ASSOCCHANGED = 0x08000000)
  System::Call 'shell32.dll::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Always register Windows file associations & Default Apps capabilities (even in silent installs).
  !insertmacro VELOX_REGISTER_FILE_ASSOCIATIONS

  ; Never block silent/unattended installs with interactive dialogs.
  IfSilent velox_hooks_done

  InitPluginsDir

  ; Resolve native 64-bit PowerShell when running inside 32-bit NSIS stub on 64-bit Windows.
  StrCpy $R1 "powershell.exe"
  IfFileExists "$WINDIR\sysnative\windowspowershell\v1.0\powershell.exe" 0 +2
    StrCpy $R1 "$WINDIR\sysnative\windowspowershell\v1.0\powershell.exe"

  ; ============================================================================
  ; 1. Video Engine: libmpv-2.dll (gpu-next + d3d11va for 4K60 on Windows)
  ; ============================================================================
  IfFileExists "$INSTDIR\libmpv-2.dll" velox_mpv_done
  IfFileExists "$LOCALAPPDATA\com.veloxplayer.app\velox-mpv\libmpv-2.dll" velox_mpv_done
  nsExec::Exec 'cmd.exe /C where.exe libmpv-2.dll >nul 2>&1'
  Pop $0
  IntCmp $0 0 velox_mpv_done

  MessageBox MB_YESNO|MB_ICONQUESTION \
    "El motor de video 4K60 (libmpv-2.dll) no esta instalado en este sistema. Velox Player no lo incluye para mantenerse ultraligero.$\r$\n$\r$\n¿Deseas descargarlo ahora (~30 MB comprimido)?$\r$\n$\r$\n• Si: Descargar e instalar libmpv-2.dll para video 4K60 acelerado por GPU.$\r$\n• No: Continuar solo con audio (podras descargarlo luego desde el reproductor)." \
    IDYES velox_mpv_download IDNO velox_mpv_done

velox_mpv_download:
  DetailPrint "Descargando motor de video libmpv-2.dll (gpu-next + d3d11va)..."
  CreateDirectory "$LOCALAPPDATA\com.veloxplayer.app\velox-mpv"

  ; Write script to a temporary .ps1 file to avoid NSIS's 1024-char inline string limit.
  ; Use $$ to emit literal '$' characters in NSIS FileWrite strings.
  FileOpen $R0 "$PLUGINSDIR\velox-install-libmpv.ps1" w
  FileWrite $R0 "param([string]$$ErrFile)$\r$\n"
  FileWrite $R0 "$$ErrorActionPreference = 'Continue'$\r$\n"
  FileWrite $R0 "try {$\r$\n"
  FileWrite $R0 "  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12$\r$\n"
  FileWrite $R0 "  $$dir = Join-Path $$env:LOCALAPPDATA 'com.veloxplayer.app\velox-mpv'$\r$\n"
  FileWrite $R0 "  New-Item -ItemType Directory -Force -Path $$dir -ErrorAction Stop | Out-Null$\r$\n"
  FileWrite $R0 "  $$arc = Join-Path $$dir 'mpv-dev.tmp.7z'$\r$\n"
  FileWrite $R0 "  $$tmp = Join-Path $$dir 'extract_tmp'$\r$\n"
  FileWrite $R0 "  if (Test-Path $$arc) { Remove-Item $$arc -Force -ErrorAction SilentlyContinue }$\r$\n"
  FileWrite $R0 "  if (Test-Path $$tmp) { Remove-Item $$tmp -Recurse -Force -ErrorAction SilentlyContinue }$\r$\n"
  FileWrite $R0 "  New-Item -ItemType Directory -Force -Path $$tmp -ErrorAction Stop | Out-Null$\r$\n"
  FileWrite $R0 "  $$headers = @{ 'User-Agent' = 'VeloxPlayer'; 'Accept' = 'application/vnd.github+json' }$\r$\n"
  FileWrite $R0 "  $$rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest' -Headers $$headers -TimeoutSec 20 -ErrorAction Stop$\r$\n"
  FileWrite $R0 "  $$asset = $$rel.assets | Where-Object { $$_.name -like 'mpv-dev-x86_64-*.7z' -and $$_.name -notlike '*-v3-*' } | Select-Object -First 1$\r$\n"
  FileWrite $R0 "  if (-not $$asset) { $$asset = $$rel.assets | Where-Object { $$_.name -like 'mpv-dev-x86_64*.7z' } | Select-Object -First 1 }$\r$\n"
  FileWrite $R0 "  if (-not $$asset) { throw 'No se encontro paquete mpv-dev-x86_64 .7z' }$\r$\n"
  FileWrite $R0 "  & curl.exe -fsSL --retry 2 --connect-timeout 15 -o $$arc $$asset.browser_download_url$\r$\n"
  FileWrite $R0 "  if ($$LASTEXITCODE -ne 0) { throw ('curl.exe fallo descargando libmpv (codigo ' + $$LASTEXITCODE + ')') }$\r$\n"
  FileWrite $R0 "  $$z7 = (Get-Command '7z.exe' -ErrorAction SilentlyContinue).Source$\r$\n"
  FileWrite $R0 "  $$del7z = $$false$\r$\n"
  FileWrite $R0 "  if (-not $$z7) { foreach ($$cand in @('C:\Program Files\7-Zip\7z.exe','C:\Program Files (x86)\7-Zip\7z.exe')) { if (Test-Path $$cand) { $$z7 = $$cand; break } } }$\r$\n"
  FileWrite $R0 "  if (-not $$z7) { $$z7 = Join-Path $$tmp '7zr.exe'; & curl.exe -fsSL --retry 2 --connect-timeout 15 -o $$z7 'https://www.7-zip.org/a/7zr.exe'; if ($$LASTEXITCODE -ne 0) { throw ('curl.exe fallo descargando 7zr.exe (codigo ' + $$LASTEXITCODE + ')') }; $$del7z = $$true }$\r$\n"
  FileWrite $R0 "  & $$z7 e $$arc $\"-o$$tmp$\" 'libmpv-2.dll' -r -y | Out-Null$\r$\n"
  FileWrite $R0 "  if ($$LASTEXITCODE -ne 0) { throw ('7-Zip fallo extrayendo libmpv-2.dll (codigo ' + $$LASTEXITCODE + ')') }$\r$\n"
  FileWrite $R0 "  if ($$del7z) { Remove-Item $$z7 -Force -ErrorAction SilentlyContinue }$\r$\n"
  FileWrite $R0 "  $$dll = Get-ChildItem -Path $$tmp -Recurse -Filter 'libmpv-2.dll' | Select-Object -First 1$\r$\n"
  FileWrite $R0 "  if (-not $$dll) { throw 'libmpv-2.dll no encontrado en el archivo descargado' }$\r$\n"
  FileWrite $R0 "  Move-Item -Path $$dll.FullName -Destination (Join-Path $$dir 'libmpv-2.dll') -Force -ErrorAction Stop$\r$\n"
  FileWrite $R0 "  Remove-Item $$arc -Force -ErrorAction SilentlyContinue$\r$\n"
  FileWrite $R0 "  Remove-Item $$tmp -Recurse -Force -ErrorAction SilentlyContinue$\r$\n"
  FileWrite $R0 "  exit 0$\r$\n"
  FileWrite $R0 "} catch {$\r$\n"
  FileWrite $R0 "  $$msg = $$_.Exception.Message$\r$\n"
  FileWrite $R0 "  if ($$ErrFile) { [System.IO.File]::WriteAllText($$ErrFile, $$msg) }$\r$\n"
  FileWrite $R0 "  Write-Output $$msg$\r$\n"
  FileWrite $R0 "  exit 1$\r$\n"
  FileWrite $R0 "}$\r$\n"
  FileClose $R0

  Delete "$PLUGINSDIR\velox-mpv.err"
  nsExec::ExecToLog '"$R1" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\velox-install-libmpv.ps1" -ErrFile "$PLUGINSDIR\velox-mpv.err"'
  Pop $0
  IntCmp $0 0 velox_mpv_done

  StrCpy $R2 "Codigo de salida: $0"
  IfFileExists "$PLUGINSDIR\velox-mpv.err" 0 +4
    FileOpen $R3 "$PLUGINSDIR\velox-mpv.err" r
    FileRead $R3 $R2
    FileClose $R3
  MessageBox MB_ICONEXCLAMATION|MB_OK \
    "No se pudo descargar libmpv-2.dll en este momento.$\r$\nDetalle: $R2$\r$\n$\r$\nLa instalacion continuara con normalidad y podras descargarlo desde Velox Player al abrir un video."

velox_mpv_done:

  ; ============================================================================
  ; 2. Conversion Engine: ffmpeg.exe (MP3 / WAV / MP4 with metadata & cover art)
  ; ============================================================================
  nsExec::Exec 'cmd.exe /C where.exe ffmpeg >nul 2>&1'
  Pop $0
  IntCmp $0 0 velox_hooks_done

  IfFileExists "$LOCALAPPDATA\com.veloxplayer.app\velox-ffmpeg\ffmpeg.exe" velox_hooks_done

  MessageBox MB_YESNOCANCEL|MB_ICONQUESTION \
    "FFmpeg no esta instalado en este sistema. Velox Player no incluye FFmpeg para mantenerse ultraligero.$\r$\n$\r$\n¿Deseas descargar FFmpeg ahora para habilitar la conversion a MP3, WAV y MP4?$\r$\n$\r$\n• Si: Descargar version precompilada minima (solo lo necesario, recomendado).$\r$\n• No: Descargar version completa de FFmpeg (todos los codeces y filtros).$\r$\n• Cancelar: No hacer nada y finalizar la instalacion." \
    IDYES velox_ffmpeg_dl_minimal IDNO velox_ffmpeg_dl_full
  Goto velox_hooks_done

velox_ffmpeg_dl_minimal:
  DetailPrint "Descargando FFmpeg precompilado (minimo)..."
  StrCpy $1 "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
  Goto velox_ffmpeg_download

velox_ffmpeg_dl_full:
  DetailPrint "Descargando FFmpeg completo (BtbN GPL)..."
  StrCpy $1 "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip"

velox_ffmpeg_download:
  CreateDirectory "$LOCALAPPDATA\com.veloxplayer.app\velox-ffmpeg"

  FileOpen $R0 "$PLUGINSDIR\velox-install-ffmpeg.ps1" w
  FileWrite $R0 "param([string]$$Url, [string]$$ErrFile)$\r$\n"
  FileWrite $R0 "$$ErrorActionPreference = 'Continue'$\r$\n"
  FileWrite $R0 "try {$\r$\n"
  FileWrite $R0 "  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12$\r$\n"
  FileWrite $R0 "  $$dir = Join-Path $$env:LOCALAPPDATA 'com.veloxplayer.app\velox-ffmpeg'$\r$\n"
  FileWrite $R0 "  New-Item -ItemType Directory -Force -Path $$dir -ErrorAction Stop | Out-Null$\r$\n"
  FileWrite $R0 "  $$zip = Join-Path $$dir 'ffmpeg.tmp.zip'$\r$\n"
  FileWrite $R0 "  $$tmp = Join-Path $$dir 'extract_tmp'$\r$\n"
  FileWrite $R0 "  if (Test-Path $$zip) { Remove-Item $$zip -Force -ErrorAction SilentlyContinue }$\r$\n"
  FileWrite $R0 "  if (Test-Path $$tmp) { Remove-Item $$tmp -Recurse -Force -ErrorAction SilentlyContinue }$\r$\n"
  FileWrite $R0 "  New-Item -ItemType Directory -Force -Path $$tmp -ErrorAction Stop | Out-Null$\r$\n"
  FileWrite $R0 "  & curl.exe -fsSL --retry 2 --connect-timeout 15 -o $$zip $$Url$\r$\n"
  FileWrite $R0 "  if ($$LASTEXITCODE -ne 0) { throw ('curl.exe fallo descargando FFmpeg (codigo ' + $$LASTEXITCODE + ')') }$\r$\n"
  FileWrite $R0 "  & tar.exe -xf $$zip -C $$tmp '*/bin/ffmpeg.exe'$\r$\n"
  FileWrite $R0 "  $$exe = Get-ChildItem -Path $$tmp -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1$\r$\n"
  FileWrite $R0 "  if (-not $$exe) { & tar.exe -xf $$zip -C $$tmp; $$exe = Get-ChildItem -Path $$tmp -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1 }$\r$\n"
  FileWrite $R0 "  if (-not $$exe) { throw 'ffmpeg.exe no encontrado en el archivo descargado' }$\r$\n"
  FileWrite $R0 "  Move-Item -Path $$exe.FullName -Destination (Join-Path $$dir 'ffmpeg.exe') -Force -ErrorAction Stop$\r$\n"
  FileWrite $R0 "  Remove-Item $$zip -Force -ErrorAction SilentlyContinue$\r$\n"
  FileWrite $R0 "  Remove-Item $$tmp -Recurse -Force -ErrorAction SilentlyContinue$\r$\n"
  FileWrite $R0 "  exit 0$\r$\n"
  FileWrite $R0 "} catch {$\r$\n"
  FileWrite $R0 "  $$msg = $$_.Exception.Message$\r$\n"
  FileWrite $R0 "  if ($$ErrFile) { [System.IO.File]::WriteAllText($$ErrFile, $$msg) }$\r$\n"
  FileWrite $R0 "  Write-Output $$msg$\r$\n"
  FileWrite $R0 "  exit 1$\r$\n"
  FileWrite $R0 "}$\r$\n"
  FileClose $R0

  Delete "$PLUGINSDIR\velox-ffmpeg.err"
  nsExec::ExecToLog '"$R1" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\velox-install-ffmpeg.ps1" -Url "$1" -ErrFile "$PLUGINSDIR\velox-ffmpeg.err"'
  Pop $0
  IntCmp $0 0 velox_hooks_done

  StrCpy $R2 "Codigo de salida: $0"
  IfFileExists "$PLUGINSDIR\velox-ffmpeg.err" 0 +4
    FileOpen $R3 "$PLUGINSDIR\velox-ffmpeg.err" r
    FileRead $R3 $R2
    FileClose $R3
  MessageBox MB_ICONEXCLAMATION|MB_OK \
    "No se pudo descargar FFmpeg en este momento.$\r$\nDetalle: $R2$\r$\n$\r$\nLa instalacion continuara con normalidad y podras volver a elegirlo desde el conversor dentro de Velox Player."

velox_hooks_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Clean up Default Apps & Open With registrations
  !insertmacro VELOX_UNREGISTER_EXT "mp4"
  !insertmacro VELOX_UNREGISTER_EXT "m4v"
  !insertmacro VELOX_UNREGISTER_EXT "mkv"
  !insertmacro VELOX_UNREGISTER_EXT "webm"
  !insertmacro VELOX_UNREGISTER_EXT "mov"
  !insertmacro VELOX_UNREGISTER_EXT "avi"
  !insertmacro VELOX_UNREGISTER_EXT "wmv"
  !insertmacro VELOX_UNREGISTER_EXT "ogv"
  !insertmacro VELOX_UNREGISTER_EXT "3gp"
  !insertmacro VELOX_UNREGISTER_EXT "mpeg"
  !insertmacro VELOX_UNREGISTER_EXT "mpg"
  !insertmacro VELOX_UNREGISTER_EXT "ts"
  !insertmacro VELOX_UNREGISTER_EXT "flv"
  !insertmacro VELOX_UNREGISTER_EXT "mp3"
  !insertmacro VELOX_UNREGISTER_EXT "flac"
  !insertmacro VELOX_UNREGISTER_EXT "wav"
  !insertmacro VELOX_UNREGISTER_EXT "aac"
  !insertmacro VELOX_UNREGISTER_EXT "m4a"
  !insertmacro VELOX_UNREGISTER_EXT "ogg"
  !insertmacro VELOX_UNREGISTER_EXT "opus"
  !insertmacro VELOX_UNREGISTER_EXT "wma"
  !insertmacro VELOX_UNREGISTER_EXT "alac"
  !insertmacro VELOX_UNREGISTER_EXT "weba"

  DeleteRegValue HKCU "Software\RegisteredApplications" "Velox Player"
  DeleteRegKey HKCU "Software\VeloxPlayer"
  DeleteRegKey HKCU "Software\Classes\Applications\velox-player.exe"
  DeleteRegKey HKCU "Software\Classes\VeloxPlayer.Media"
  System::Call 'shell32.dll::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
