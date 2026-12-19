import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMenuPosition,
  computeSubmenuPosition,
  shouldOpenSubmenuOnHover,
  type RectLike,
  type ViewportBounds,
} from './floatingPosition';

function makeRect(left: number, top: number, width: number, height: number): RectLike {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  };
}

test('computeMenuPosition clamps all four edges and respects visualViewport offsets', () => {
  const vp: ViewportBounds = { width: 1280, height: 720, offsetLeft: 0, offsetTop: 0 };

  const normal = computeMenuPosition({
    clientX: 120,
    clientY: 140,
    menuWidth: 248,
    menuHeight: 360,
    viewport: vp,
  });
  assert.equal(normal.left, 120);
  assert.equal(normal.top, 140);
  assert.equal(normal.maxWidth, 1264);
  assert.equal(normal.maxHeight, 704);

  const corner = computeMenuPosition({
    clientX: 1275,
    clientY: 715,
    menuWidth: 248,
    menuHeight: 360,
    viewport: vp,
  });
  assert.equal(corner.left, 1280 - 8 - 248);
  assert.equal(corner.top, 720 - 8 - 360);

  const shiftedVp: ViewportBounds = { width: 400, height: 300, offsetLeft: 50, offsetTop: 80 };
  const clamped = computeMenuPosition({
    clientX: 10,
    clientY: 20,
    menuWidth: 248,
    menuHeight: 380,
    viewport: shiftedVp,
  });
  assert.equal(clamped.left, 58);
  assert.equal(clamped.top, 88);
  assert.equal(clamped.maxHeight, 284);
});

test('computeSubmenuPosition flips right -> left -> overlay cleanly', () => {
  const desktop: ViewportBounds = { width: 1280, height: 720, offsetLeft: 0, offsetTop: 0 };

  const right = computeSubmenuPosition({
    anchorRect: makeRect(100, 120, 248, 36),
    submenuWidth: 216,
    submenuHeight: 320,
    viewport: desktop,
  });
  assert.equal(right.placement, 'right');
  assert.equal(right.left, 344);
  assert.equal(right.top, 120);

  const left = computeSubmenuPosition({
    anchorRect: makeRect(1020, 120, 248, 36),
    submenuWidth: 216,
    submenuHeight: 320,
    viewport: desktop,
  });
  assert.equal(left.placement, 'left');
  assert.equal(left.left, 1020 + 4 - 216);

  const narrow: ViewportBounds = { width: 320, height: 568, offsetLeft: 0, offsetTop: 0 };
  const overlay = computeSubmenuPosition({
    anchorRect: makeRect(36, 120, 248, 36),
    submenuWidth: 216,
    submenuHeight: 380,
    viewport: narrow,
  });
  assert.equal(overlay.placement, 'overlay');
  assert.ok(overlay.left >= 8);
  assert.ok(overlay.left + 216 <= 312);
});

test('computeSubmenuPosition never escapes viewport across exhaustive size and anchor matrix', () => {
  const viewports: ViewportBounds[] = [
    { width: 240, height: 320, offsetLeft: 0, offsetTop: 0 },
    { width: 320, height: 480, offsetLeft: 0, offsetTop: 0 },
    { width: 320, height: 568, offsetLeft: 0, offsetTop: 0 },
    { width: 390, height: 844, offsetLeft: 0, offsetTop: 0 },
    { width: 480, height: 300, offsetLeft: 0, offsetTop: 0 },
    { width: 640, height: 360, offsetLeft: 0, offsetTop: 0 },
    { width: 768, height: 600, offsetLeft: 0, offsetTop: 0 },
    { width: 1440, height: 900, offsetLeft: 0, offsetTop: 0 },
    { width: 380, height: 420, offsetLeft: 24, offsetTop: 40 },
  ];

  const submenus = [
    { width: 192, height: 220 },
    { width: 216, height: 384 },
    { width: 260, height: 520 },
  ];

  for (const vp of viewports) {
    const vpLeft = vp.offsetLeft + 8;
    const vpTop = vp.offsetTop + 8;
    const vpRight = vp.offsetLeft + vp.width - 8;
    const vpBottom = vp.offsetTop + vp.height - 8;

    const menuPos = computeMenuPosition({
      clientX: vp.offsetLeft + vp.width * 0.9,
      clientY: vp.offsetTop + vp.height * 0.9,
      menuWidth: 248,
      menuHeight: 380,
      viewport: vp,
    });
    const menuW = Math.min(248, menuPos.maxWidth);
    const menuH = Math.min(380, menuPos.maxHeight);

    assert.ok(menuPos.left >= vpLeft, `menu left out of bounds for ${vp.width}x${vp.height}`);
    assert.ok(menuPos.left + menuW <= vpRight, `menu right out of bounds for ${vp.width}x${vp.height}`);
    assert.ok(menuPos.top >= vpTop, `menu top out of bounds for ${vp.width}x${vp.height}`);
    assert.ok(menuPos.top + menuH <= vpBottom, `menu bottom out of bounds for ${vp.width}x${vp.height}`);

    for (const sub of submenus) {
      const anchorYs = [
        vp.offsetTop + 8,
        vp.offsetTop + vp.height * 0.45,
        vp.offsetTop + vp.height - 44,
      ];
      for (const anchorY of anchorYs) {
        const res = computeSubmenuPosition({
          anchorRect: makeRect(menuPos.left, anchorY, menuW, 36),
          submenuWidth: sub.width,
          submenuHeight: sub.height,
          viewport: vp,
        });
        const effW = Math.min(sub.width, res.maxWidth);
        const effH = Math.min(sub.height, res.maxHeight);

        assert.ok(res.left >= vpLeft, `submenu left < vpLeft (${res.left} < ${vpLeft}) @ ${vp.width}x${vp.height}`);
        assert.ok(res.left + effW <= vpRight, `submenu right > vpRight @ ${vp.width}x${vp.height}`);
        assert.ok(res.top >= vpTop, `submenu top < vpTop @ ${vp.width}x${vp.height}`);
        assert.ok(res.top + effH <= vpBottom, `submenu bottom > vpBottom @ ${vp.width}x${vp.height}`);
      }
    }
  }
});

test('shouldOpenSubmenuOnHover disables hover auto-open on narrow overlay viewports', () => {
  assert.equal(shouldOpenSubmenuOnHover({ viewportWidth: 320, submenuWidth: 216 }), false);
  assert.equal(shouldOpenSubmenuOnHover({ viewportWidth: 440, submenuWidth: 216 }), false);
  assert.equal(shouldOpenSubmenuOnHover({ viewportWidth: 476, submenuWidth: 216 }), true);
  assert.equal(shouldOpenSubmenuOnHover({ viewportWidth: 600, submenuWidth: 192 }), true);
  assert.equal(shouldOpenSubmenuOnHover({ viewportWidth: 1440, submenuWidth: 216 }), true);
});
