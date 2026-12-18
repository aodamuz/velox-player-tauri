; Velox Player — Post-install optional external engines (NSIS hook for Tauri v2)
; Zero libmpv-2.dll or ffmpeg.exe bytes are bundled inside the installer.

!macro NSIS_HOOK_POSTINSTALL
  ; Never block silent/unattended installs with interactive dialogs.
  IfSilent velox_hooks_done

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
  nsExec::ExecToLog "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command $\"$$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $$dir=Join-Path $$env:LOCALAPPDATA 'com.veloxplayer.app\velox-mpv'; $$arc=Join-Path $$dir 'mpv-dev.tmp.7z'; $$tmp=Join-Path $$dir 'extract_tmp'; if(Test-Path $$tmp){Remove-Item $$tmp -Recurse -Force}; New-Item -ItemType Directory -Force -Path $$tmp|Out-Null; $$rel=Invoke-RestMethod -Uri 'https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/latest' -Headers @{'User-Agent'='VeloxPlayer';'Accept'='application/vnd.github+json'}; $$asset=$$rel.assets|Where-Object{$$_.name -like 'mpv-dev-x86_64-*.7z' -and $$_.name -notlike '*-v3-*'}|Select-Object -First 1; if(-not $$asset){$$asset=$$rel.assets|Where-Object{$$_.name -like 'mpv-dev-x86_64*.7z'}|Select-Object -First 1}; if(-not $$asset){throw 'No se encontro paquete mpv-dev-x86_64 .7z'}; curl.exe -fSL --retry 2 --connect-timeout 15 -o $$arc $$asset.browser_download_url; if($$LASTEXITCODE -ne 0){throw 'curl libmpv failed'}; $$z7=(Get-Command '7z.exe' -ErrorAction SilentlyContinue).Source; $$del7z=$$false; if(-not $$z7){foreach($$cand in @('C:\Program Files\7-Zip\7z.exe','C:\Program Files (x86)\7-Zip\7z.exe')){if(Test-Path $$cand){$$z7=$$cand;break}}}; if(-not $$z7){$$z7=Join-Path $$tmp '7zr.exe'; curl.exe -fSL --retry 2 --connect-timeout 15 -o $$z7 'https://www.7-zip.org/a/7zr.exe'; if($$LASTEXITCODE -ne 0){throw 'curl 7zr failed'}; $$del7z=$$true}; & $$z7 e $$arc ('-o'+$$tmp) 'libmpv-2.dll' -r -y|Out-Null; if($$LASTEXITCODE -ne 0){throw '7z extract failed'}; if($$del7z){Remove-Item $$z7 -Force -ErrorAction SilentlyContinue}; $$dll=Get-ChildItem -Path $$tmp -Recurse -Filter 'libmpv-2.dll'|Select-Object -First 1; if(-not $$dll){throw 'libmpv-2.dll no encontrado'}; Move-Item -Path $$dll.FullName -Destination (Join-Path $$dir 'libmpv-2.dll') -Force; Remove-Item $$arc -Force -ErrorAction SilentlyContinue; Remove-Item $$tmp -Recurse -Force -ErrorAction SilentlyContinue$\""
  Pop $0
  IntCmp $0 0 velox_mpv_done
  MessageBox MB_ICONEXCLAMATION|MB_OK \
    "No se pudo descargar libmpv-2.dll en este momento. La instalacion continuara con normalidad y podras descargarlo desde Velox Player al abrir un video."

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
  nsExec::ExecToLog "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command $\"$$ErrorActionPreference='Stop'; $$dir=Join-Path $$env:LOCALAPPDATA 'com.veloxplayer.app\velox-ffmpeg'; $$zip=Join-Path $$dir 'ffmpeg.tmp.zip'; $$tmp=Join-Path $$dir 'extract_tmp'; if(Test-Path $$tmp){Remove-Item $$tmp -Recurse -Force}; New-Item -ItemType Directory -Force -Path $$tmp|Out-Null; curl.exe -fSL --retry 2 --connect-timeout 15 -o $$zip '$1'; if($$LASTEXITCODE -ne 0){throw 'curl failed'}; tar.exe -xf $$zip -C $$tmp '*/bin/ffmpeg.exe'; $$exe=Get-ChildItem -Path $$tmp -Recurse -Filter 'ffmpeg.exe'|Select-Object -First 1; if(-not $$exe){tar.exe -xf $$zip -C $$tmp; $$exe=Get-ChildItem -Path $$tmp -Recurse -Filter 'ffmpeg.exe'|Select-Object -First 1}; if(-not $$exe){throw 'ffmpeg.exe no encontrado'}; Move-Item -Path $$exe.FullName -Destination (Join-Path $$dir 'ffmpeg.exe') -Force; Remove-Item $$zip -Force -ErrorAction SilentlyContinue; Remove-Item $$tmp -Recurse -Force -ErrorAction SilentlyContinue$\""
  Pop $0
  IntCmp $0 0 velox_hooks_done
  MessageBox MB_ICONEXCLAMATION|MB_OK \
    "No se pudo descargar FFmpeg en este momento. La instalacion continuara con normalidad y podras volver a elegirlo desde el conversor dentro de Velox Player."

velox_hooks_done:
!macroend
