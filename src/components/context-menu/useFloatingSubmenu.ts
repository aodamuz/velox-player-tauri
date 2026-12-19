import type { RefObject } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import {
  computeSubmenuPosition,
  getViewportBounds,
  type FloatingSubmenuResult,
} from './floatingPosition';

interface UseFloatingSubmenuOptions {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  fallbackWidth: number;
  fallbackHeight: number;
}

const DEFAULT_STYLE: FloatingSubmenuResult = {
  left: 0,
  top: 0,
  maxWidth: 320,
  maxHeight: 384,
  placement: 'right',
};

/**
 * Synchronously measures the trigger button and rendered submenu panel before
 * paint (`useLayoutEffect`) and keeps it strictly inside the visible viewport
 * across resizes and visualViewport shifts.
 */
export function useFloatingSubmenu({
  open,
  anchorRef,
  panelRef,
  fallbackWidth,
  fallbackHeight,
}: UseFloatingSubmenuOptions): FloatingSubmenuResult {
  const [pos, setPos] = useState<FloatingSubmenuResult>(DEFAULT_STYLE);

  useLayoutEffect(() => {
    if (!open) return;

    const update = () => {
      const anchor = anchorRef.current;
      const panel = panelRef.current;
      if (!anchor) return;

      const anchorRect = anchor.getBoundingClientRect();
      // Read natural content size so clamping responds to real rendered height/width.
      const submenuWidth = panel
        ? Math.max(panel.scrollWidth, panel.offsetWidth, 1)
        : fallbackWidth;
      const submenuHeight = panel
        ? Math.max(panel.scrollHeight, panel.offsetHeight, 1)
        : fallbackHeight;

      const next = computeSubmenuPosition({
        anchorRect,
        submenuWidth,
        submenuHeight,
        viewport: getViewportBounds(),
      });

      setPos((prev) =>
        prev.left === next.left &&
        prev.top === next.top &&
        prev.maxWidth === next.maxWidth &&
        prev.maxHeight === next.maxHeight &&
        prev.placement === next.placement
          ? prev
          : next,
      );
    };

    update();

    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function' && panelRef.current) {
      ro = new ResizeObserver(update);
      ro.observe(panelRef.current);
    }

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [open, anchorRef, panelRef, fallbackWidth, fallbackHeight]);

  return pos;
}
