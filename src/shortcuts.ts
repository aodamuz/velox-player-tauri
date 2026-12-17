export type PlayerAction =
  | { type: 'TogglePlayPause' }
  | { type: 'SeekRelative'; delta: number }
  | { type: 'SeekPercent'; percent: number }
  | { type: 'FrameStep'; forward: boolean }
  | { type: 'AdjustVolume'; delta: number }
  | { type: 'ToggleMute' }
  | { type: 'ToggleCompressor' }
  | { type: 'ToggleHistory' }
  | { type: 'ToggleFullscreen' }
  | { type: 'ExitFullscreen' }
  | { type: 'AdjustSpeed'; delta: number }
  | { type: 'ResetSpeed' }
  | { type: 'NextTrack' }
  | { type: 'PrevTrack' }
  | { type: 'ToggleLoop' }
  | { type: 'OpenFile' };

export function mapKeyDown(e: KeyboardEvent): PlayerAction | null {
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable)
  ) {
    return null;
  }

  const ctrl = e.ctrlKey || e.metaKey;
  const shift = e.shiftKey;
  const alt = e.altKey;
  const key = e.key;
  const upper = key.toUpperCase();

  if (alt && key === 'Enter') {
    return { type: 'ToggleFullscreen' };
  }

  if (ctrl && upper === 'O') {
    return { type: 'OpenFile' };
  }

  switch (key) {
    case ' ':
      return { type: 'TogglePlayPause' };
    case 'ArrowLeft': {
      const step = ctrl && shift ? -60 : ctrl ? -10 : shift ? -30 : -5;
      return { type: 'SeekRelative', delta: step };
    }
    case 'ArrowRight': {
      const step = ctrl && shift ? 60 : ctrl ? 10 : shift ? 30 : 5;
      return { type: 'SeekRelative', delta: step };
    }
    case 'ArrowUp':
      return { type: 'AdjustVolume', delta: 0.05 };
    case 'ArrowDown':
      return { type: 'AdjustVolume', delta: -0.05 };
    case 'Escape':
      return { type: 'ExitFullscreen' };
    case 'F11':
      return { type: 'ToggleFullscreen' };
    case 'PageDown':
      return { type: 'NextTrack' };
    case 'PageUp':
      return { type: 'PrevTrack' };
    case 'Backspace':
      return { type: 'ResetSpeed' };
    case ',':
      return { type: 'FrameStep', forward: false };
    case '.':
      return { type: 'FrameStep', forward: true };
    case '[':
      return { type: 'AdjustSpeed', delta: -0.25 };
    case ']':
      return { type: 'AdjustSpeed', delta: 0.25 };
  }

  if (ctrl || alt) return null;

  switch (upper) {
    case 'K':
      return { type: 'TogglePlayPause' };
    case 'J':
      return { type: 'SeekRelative', delta: -10 };
    case 'L':
      return { type: 'SeekRelative', delta: 10 };
    case 'M':
      return { type: 'ToggleMute' };
    case 'C':
      return { type: 'ToggleCompressor' };
    case 'H':
      return { type: 'ToggleHistory' };
    case 'F':
      return { type: 'ToggleFullscreen' };
    case 'N':
      return { type: 'NextTrack' };
    case 'P':
      return { type: 'PrevTrack' };
    case 'R':
      return { type: 'ToggleLoop' };
    case 'O':
      return { type: 'OpenFile' };
  }

  if (key >= '0' && key <= '9') {
    const pct = Number(key) * 10;
    return { type: 'SeekPercent', percent: pct };
  }

  return null;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00';
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  if (h > 0) {
    return `${h}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}
