/**
 * Pure width-driven responsive layout solver for the streamlined PlayerControlBar.
 * Primary row holds only everyday controls:
 *   Left:  Prev, Play/Pause, Next, Time
 *   Right: Mute, [Volume slider], Fullscreen, More (⋮)
 * Secondary actions (Speed, Repeat, Volume leveler, History, Open, Convert, Settings)
 * live neatly inside the ⋮ overflow menu so the bar stays calm and spacious.
 */

export type ControlBarLayoutMode = 'full' | 'compact-single' | 'two-row' | 'ultra-compact';

export interface ControlBarLayoutSpec {
  mode: ControlBarLayoutMode;
  rows: 1 | 2;
  buttonSize: number;
  playButtonSize: number;
  iconSize: number;
  gap: number;
  showVolumeSlider: boolean;
  volumeSliderWidth: number;
  compactTime: boolean;
  padX: number;
}

export interface ControlBarLayoutInput {
  /** Exact inner usable width (content box) inside the control bar dock, in px. */
  width: number;
  /** True when media duration is >= 1 hour (formats as HH:MM:SS / HH:MM:SS). */
  isLongDuration: boolean;
}

// Conservative pixel widths for monospace tabular time readouts across OS font metrics.
const TIME_WIDTH_FULL_SHORT = 128; // "00:33 / 02:58"
const TIME_WIDTH_FULL_LONG = 168; // "01:23:45 / 02:34:56"
const TIME_WIDTH_COMPACT_SHORT = 114;
const TIME_WIDTH_COMPACT_LONG = 152;

const MIN_CLUSTER_GAP = 32;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Computes exact pixel budget required for the single-row layout with inline volume slider.
 * Left cluster: Prev, Play, Next, Time
 * Right cluster: Mute, [VolSlider], Fullscreen, More (⋮)
 */
export function computeSingleRowWidth(
  buttonSize: number,
  playButtonSize: number,
  timeWidth: number,
  volumeSliderWidth: number,
  gap: number,
): number {
  // Left cluster: Prev, Play (+mx-0.5 = 4px), Next, Time (+ml-2 = 8px)
  const left = buttonSize * 2 + (playButtonSize + 4) + (timeWidth + 8) + gap * 3;
  // Right cluster: Mute, [VolSlider (+mx-1 = 8px)], Fullscreen, More
  const volBlock = volumeSliderWidth > 0 ? volumeSliderWidth + 8 : 0;
  const right = buttonSize * 3 + volBlock + gap * 2 + (volumeSliderWidth > 0 ? gap : 0);
  return left + right + MIN_CLUSTER_GAP;
}

/**
 * Computes exact pixel budget required for Row 1 of the two-row layout:
 * Left: Time readout
 * Right: Mute, [VolSlider]
 */
export function computeTwoRowHeaderWidth(
  buttonSize: number,
  timeWidth: number,
  volumeSliderWidth: number,
  gap: number,
): number {
  const volBlock = volumeSliderWidth > 0 ? volumeSliderWidth + 8 : 0;
  const right = buttonSize + volBlock + (volumeSliderWidth > 0 ? gap : 0);
  return timeWidth + right + 24;
}

/**
 * Solves the optimal non-overlapping control bar layout for ANY width.
 */
export function computeControlBarLayout({
  width,
  isLongDuration,
}: ControlBarLayoutInput): ControlBarLayoutSpec {
  const safeWidth = Number.isFinite(width) && width > 0 ? Math.floor(width) : 0;

  // 1. Full desktop single-row layout (generous 40px buttons + 80..112px fluid volume slider)
  const fullTimeW = isLongDuration ? TIME_WIDTH_FULL_LONG : TIME_WIDTH_FULL_SHORT;
  const minFullVol = 80;
  const fullMinRequired = computeSingleRowWidth(40, 44, fullTimeW, minFullVol, 6);
  if (safeWidth >= fullMinRequired) {
    const spare = safeWidth - fullMinRequired;
    return {
      mode: 'full',
      rows: 1,
      buttonSize: 40,
      playButtonSize: 44,
      iconSize: 18,
      gap: 6,
      showVolumeSlider: true,
      volumeSliderWidth: clamp(minFullVol + Math.floor(spare * 0.15), 80, 112),
      compactTime: false,
      padX: 20,
    };
  }

  // 2. Compact single-row layout (36px buttons + 58..80px volume slider, strictly non-overlapping)
  const compactTimeW = isLongDuration ? TIME_WIDTH_COMPACT_LONG : TIME_WIDTH_COMPACT_SHORT;
  const minCompactVol = 58;
  const compactMinRequired = computeSingleRowWidth(36, 40, compactTimeW, minCompactVol, 4);
  if (safeWidth >= compactMinRequired) {
    const spare = safeWidth - compactMinRequired;
    return {
      mode: 'compact-single',
      rows: 1,
      buttonSize: 36,
      playButtonSize: 40,
      iconSize: 17,
      gap: 4,
      showVolumeSlider: true,
      volumeSliderWidth: clamp(minCompactVol + Math.floor(spare * 0.25), 58, 80),
      compactTime: true,
      padX: 16,
    };
  }

  // 3. Two-row layout for narrow phones / embedded panes (keeps inline volume slider when Row 1 fits)
  const ultraNarrowThreshold = 280;
  if (safeWidth >= ultraNarrowThreshold) {
    const row1Btn = 34;
    const minRow1Vol = 56;
    const row1WithVol = computeTwoRowHeaderWidth(row1Btn, compactTimeW, minRow1Vol, 2);
    const showVol = safeWidth >= row1WithVol;
    const volWidth = showVol
      ? clamp(minRow1Vol + Math.floor((safeWidth - row1WithVol) * 0.35), 56, 96)
      : 0;

    return {
      mode: 'two-row',
      rows: 2,
      buttonSize: safeWidth >= 360 ? 38 : 34,
      playButtonSize: safeWidth >= 360 ? 42 : 38,
      iconSize: 16,
      gap: safeWidth >= 360 ? 4 : 2,
      showVolumeSlider: showVol,
      volumeSliderWidth: volWidth,
      compactTime: true,
      padX: 14,
    };
  }

  // 4. Ultra-compact two-row fallback for very narrow embedded windows (< 280px inner width)
  return {
    mode: 'ultra-compact',
    rows: 2,
    buttonSize: 30,
    playButtonSize: 36,
    iconSize: 15,
    gap: 2,
    showVolumeSlider: false,
    volumeSliderWidth: 0,
    compactTime: true,
    padX: 10,
  };
}
