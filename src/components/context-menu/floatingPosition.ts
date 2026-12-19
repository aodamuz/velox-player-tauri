export interface ViewportBounds {
  width: number;
  height: number;
  offsetLeft: number;
  offsetTop: number;
}

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface FloatingBoxResult {
  left: number;
  top: number;
  maxWidth: number;
  maxHeight: number;
}

export type SubmenuPlacement = 'right' | 'left' | 'overlay';

export interface FloatingSubmenuResult extends FloatingBoxResult {
  placement: SubmenuPlacement;
}

export const DEFAULT_VIEWPORT_PADDING = 8;
export const DEFAULT_SUBMENU_OVERLAP = 4;

/**
 * Reads the currently visible viewport using `window.visualViewport` when
 * available so pinch-zoom and on-screen keyboards are respected.
 */
export function getViewportBounds(): ViewportBounds {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 720, offsetLeft: 0, offsetTop: 0 };
  }
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return {
      width: vv.width,
      height: vv.height,
      offsetLeft: vv.offsetLeft,
      offsetTop: vv.offsetTop,
    };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    offsetLeft: 0,
    offsetTop: 0,
  };
}

/**
 * Clamps a primary context menu strictly inside the visible viewport on all
 * four edges, computing maxWidth/maxHeight so very small viewports scroll
 * internally instead of clipping off-screen.
 */
export function computeMenuPosition({
  clientX,
  clientY,
  menuWidth,
  menuHeight,
  viewport,
  padding = DEFAULT_VIEWPORT_PADDING,
}: {
  clientX: number;
  clientY: number;
  menuWidth: number;
  menuHeight: number;
  viewport: ViewportBounds;
  padding?: number;
}): FloatingBoxResult {
  const safePad = Math.max(0, Math.min(padding, Math.floor(Math.min(viewport.width, viewport.height) / 4)));
  const vpLeft = viewport.offsetLeft + safePad;
  const vpTop = viewport.offsetTop + safePad;
  const maxWidth = Math.max(0, viewport.width - safePad * 2);
  const maxHeight = Math.max(0, viewport.height - safePad * 2);

  const effectiveWidth = Math.min(Math.max(0, menuWidth), maxWidth);
  const effectiveHeight = Math.min(Math.max(0, menuHeight), maxHeight);

  const maxLeft = Math.max(vpLeft, viewport.offsetLeft + viewport.width - safePad - effectiveWidth);
  const maxTop = Math.max(vpTop, viewport.offsetTop + viewport.height - safePad - effectiveHeight);

  const left = Math.round(Math.min(Math.max(vpLeft, clientX), maxLeft));
  const top = Math.round(Math.min(Math.max(vpTop, clientY), maxTop));

  return { left, top, maxWidth, maxHeight };
}

/**
 * Popper-like zero-dependency placement solver for submenus:
 * - Prefers opening to the right of the trigger (`anchorRect.right - overlap`).
 * - Flips cleanly to the left if there isn't room on the right.
 * - On narrow viewports where neither side fits without clipping, places the
 *   submenu cleanly inside the viewport (`overlay`) clamped to both edges.
 * - Vertically aligns with the trigger top, shifts upward if needed so the
 *   bottom never clips, and caps `maxHeight` to the visible viewport height.
 */
export function computeSubmenuPosition({
  anchorRect,
  submenuWidth,
  submenuHeight,
  viewport,
  padding = DEFAULT_VIEWPORT_PADDING,
  overlap = DEFAULT_SUBMENU_OVERLAP,
}: {
  anchorRect: RectLike;
  submenuWidth: number;
  submenuHeight: number;
  viewport: ViewportBounds;
  padding?: number;
  overlap?: number;
}): FloatingSubmenuResult {
  const safePad = Math.max(0, Math.min(padding, Math.floor(Math.min(viewport.width, viewport.height) / 4)));
  const vpLeft = viewport.offsetLeft + safePad;
  const vpTop = viewport.offsetTop + safePad;
  const vpRight = viewport.offsetLeft + viewport.width - safePad;
  const vpBottom = viewport.offsetTop + viewport.height - safePad;

  const maxWidth = Math.max(0, vpRight - vpLeft);
  const maxHeight = Math.max(0, vpBottom - vpTop);
  const effectiveWidth = Math.min(Math.max(0, submenuWidth), maxWidth);
  const effectiveHeight = Math.min(Math.max(0, submenuHeight), maxHeight);

  const rightCandidate = anchorRect.right - overlap;
  const leftCandidate = anchorRect.left + overlap - effectiveWidth;

  let placement: SubmenuPlacement;
  let rawLeft: number;

  if (rightCandidate + effectiveWidth <= vpRight) {
    placement = 'right';
    rawLeft = rightCandidate;
  } else if (leftCandidate >= vpLeft) {
    placement = 'left';
    rawLeft = leftCandidate;
  } else {
    placement = 'overlay';
    // Choose the side with slightly more room, then clamp strictly inside viewport.
    const spaceRight = vpRight - rightCandidate;
    const spaceLeft = anchorRect.left + overlap - vpLeft;
    rawLeft = spaceRight >= spaceLeft ? vpRight - effectiveWidth : vpLeft;
  }

  const maxLeft = Math.max(vpLeft, vpRight - effectiveWidth);
  const left = Math.round(Math.min(Math.max(vpLeft, rawLeft), maxLeft));

  // Shift vertically to stay strictly within [vpTop, vpBottom - effectiveHeight].
  const maxTop = Math.max(vpTop, vpBottom - effectiveHeight);
  const top = Math.round(Math.min(Math.max(vpTop, anchorRect.top), maxTop));

  return { left, top, maxWidth, maxHeight, placement };
}

/**
 * Only auto-open submenus on hover when there is enough horizontal space to
 * display the submenu beside the parent menu without covering the trigger.
 */
export function shouldOpenSubmenuOnHover({
  viewportWidth,
  menuWidth = 248,
  submenuWidth = 216,
  padding = DEFAULT_VIEWPORT_PADDING,
  overlap = DEFAULT_SUBMENU_OVERLAP,
}: {
  viewportWidth: number;
  menuWidth?: number;
  submenuWidth?: number;
  padding?: number;
  overlap?: number;
}): boolean {
  return viewportWidth >= menuWidth + submenuWidth - overlap + padding * 2;
}
