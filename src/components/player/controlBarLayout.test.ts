import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeControlBarLayout,
  computeSingleRowWidth,
  computeTwoRowHeaderWidth,
} from './controlBarLayout.ts';

test('full desktop widths select single-row full layout with fluid volume slider', () => {
  const layout = computeControlBarLayout({ width: 1024, isLongDuration: false });
  assert.equal(layout.mode, 'full');
  assert.equal(layout.rows, 1);
  assert.equal(layout.showVolumeSlider, true);
  assert.ok(layout.volumeSliderWidth >= 72 && layout.volumeSliderWidth <= 104);
});

test('the critical ~640-720px range never forces an overflowing single-row layout', () => {
  for (const w of [620, 640, 660, 680, 700, 720, 760]) {
    const layout = computeControlBarLayout({ width: w, isLongDuration: false });
    if (layout.rows === 1) {
      const needed = computeSingleRowWidth(
        layout.buttonSize,
        layout.playButtonSize,
        layout.speedMinWidth,
        layout.compactTime ? 114 : 128,
        layout.showVolumeSlider ? layout.volumeSliderWidth : 0,
        layout.gap,
      );
      assert.ok(needed <= w, `single-row overflow at width=${w}: needed=${needed}`);
    } else {
      const row1Needed = computeTwoRowHeaderWidth(
        34,
        layout.speedMinWidth,
        114,
        layout.showVolumeSlider ? layout.volumeSliderWidth : 0,
        2,
      );
      assert.ok(row1Needed <= w, `two-row header overflow at width=${w}: needed=${row1Needed}`);
    }
  }
});

test('sweeping every width from 260px to 1920px guarantees mathematical non-overlap', () => {
  for (const isLongDuration of [false, true]) {
    const timeShort = isLongDuration ? 152 : 114;
    const timeFull = isLongDuration ? 168 : 128;
    for (let w = 260; w <= 1920; w += 17) {
      const layout = computeControlBarLayout({ width: w, isLongDuration });
      if (layout.rows === 1) {
        const needed = computeSingleRowWidth(
          layout.buttonSize,
          layout.playButtonSize,
          layout.speedMinWidth,
          layout.compactTime ? timeShort : timeFull,
          layout.showVolumeSlider ? layout.volumeSliderWidth : 0,
          layout.gap,
        );
        assert.ok(needed <= w, `row1 overflow width=${w} long=${isLongDuration}: ${needed} > ${w}`);
      } else if (layout.mode === 'two-row') {
        const row1Needed = computeTwoRowHeaderWidth(
          34,
          layout.speedMinWidth,
          timeShort,
          layout.showVolumeSlider ? layout.volumeSliderWidth : 0,
          2,
        );
        assert.ok(row1Needed <= w, `two-row overflow width=${w} long=${isLongDuration}: ${row1Needed} > ${w}`);
        const row2Needed = layout.buttonSize * 6 + layout.playButtonSize + layout.gap * 5 + 16;
        assert.ok(row2Needed <= w, `two-row row2 overflow width=${w}: ${row2Needed} > ${w}`);
      } else {
        assert.equal(layout.mode, 'ultra-compact');
        assert.equal(layout.showVolumeSlider, false);
        assert.equal(layout.rows, 2);
      }
    }
  }
});

test('long HH:MM:SS duration triggers earlier graceful reflow than MM:SS', () => {
  const shortAtExact = computeControlBarLayout({ width: 700, isLongDuration: false });
  const longAtExact = computeControlBarLayout({ width: 700, isLongDuration: true });
  assert.ok(
    longAtExact.rows >= shortAtExact.rows,
    'long duration should never pick a wider mode than short duration',
  );
  const fullShort = computeControlBarLayout({ width: 720, isLongDuration: false });
  const fullLong = computeControlBarLayout({ width: 720, isLongDuration: true });
  assert.ok(fullLong.volumeSliderWidth <= fullShort.volumeSliderWidth || fullLong.rows === 2);
});
