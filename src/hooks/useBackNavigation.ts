import { useEffect, useRef } from 'react';

/**
 * Synchronizes the logical overlay/navigation stack depth with browser History API
 * so mobile hardware Back buttons and edge-swipe Back gestures navigate within the app
 * without closing it prematurely, and without race conditions on modal-to-modal swaps.
 */
export function useBackNavigation(backDepth: number, onPopTopmostLayer: () => void): void {
  const historyDepthRef = useRef(0);
  const ignorePopCountRef = useRef(0);
  const onPopRef = useRef(onPopTopmostLayer);
  onPopRef.current = onPopTopmostLayer;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePopState = () => {
      if (ignorePopCountRef.current > 0) {
        ignorePopCountRef.current -= 1;
        return;
      }
      if (historyDepthRef.current > 0) {
        historyDepthRef.current -= 1;
      }
      onPopRef.current();
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const currentDepth = historyDepthRef.current;

    if (backDepth > currentDepth) {
      const diff = backDepth - currentDepth;
      for (let i = 1; i <= diff; i++) {
        window.history.pushState({ taskflowDepth: currentDepth + i }, '');
      }
      historyDepthRef.current = backDepth;
    } else if (backDepth < currentDepth) {
      const diff = currentDepth - backDepth;
      ignorePopCountRef.current += diff;
      historyDepthRef.current = backDepth;
      window.history.go(-diff);
    }
  }, [backDepth]);
}
