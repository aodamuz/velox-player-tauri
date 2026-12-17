import { useEffect, useState } from 'preact/hooks';
import { PointerInputKind, shouldShowHistoryButton } from './playerState';

const FINE_HOVER_QUERY = '(hover: hover) and (pointer: fine)';
const NARROW_VIEWPORT_QUERY = '(max-width: 767px)';

function readMediaMatch(query: string, fallback: boolean): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return fallback;
  }
  return window.matchMedia(query).matches;
}

function normalizePointerType(pointerType: string): PointerInputKind | null {
  if (pointerType === 'mouse' || pointerType === 'touch' || pointerType === 'pen') {
    return pointerType;
  }
  return null;
}

export function useInputMode(): { usingMouse: boolean; showHistoryButton: boolean } {
  const [hasFineHoverPointer, setHasFineHoverPointer] = useState<boolean>(() =>
    readMediaMatch(FINE_HOVER_QUERY, true),
  );
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    readMediaMatch(NARROW_VIEWPORT_QUERY, false),
  );
  const [lastPointerType, setLastPointerType] = useState<PointerInputKind | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const fineHoverMql = window.matchMedia(FINE_HOVER_QUERY);
    const narrowMql = window.matchMedia(NARROW_VIEWPORT_QUERY);

    const onFineHoverChange = (e: MediaQueryListEvent) => {
      setHasFineHoverPointer(e.matches);
      setLastPointerType(null);
    };
    const onNarrowChange = (e: MediaQueryListEvent) => {
      setIsNarrowViewport(e.matches);
    };

    setHasFineHoverPointer(fineHoverMql.matches);
    setIsNarrowViewport(narrowMql.matches);

    fineHoverMql.addEventListener('change', onFineHoverChange);
    narrowMql.addEventListener('change', onNarrowChange);

    return () => {
      fineHoverMql.removeEventListener('change', onFineHoverChange);
      narrowMql.removeEventListener('change', onNarrowChange);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const onPointerDown = (e: PointerEvent) => {
      const kind = normalizePointerType(e.pointerType);
      if (kind) {
        setLastPointerType((prev) => (prev === kind ? prev : kind));
      }
    };

    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
    };
  }, []);

  const showHistoryButton = shouldShowHistoryButton({
    hasFineHoverPointer,
    isNarrowViewport,
    lastPointerType,
  });

  return {
    usingMouse: !showHistoryButton,
    showHistoryButton,
  };
}
