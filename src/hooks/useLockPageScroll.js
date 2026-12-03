import { useEffect } from 'react';

/**
 * Stops the page behind a full-screen layer (the combat simulator) from scrolling while
 * `active` is true. Without it the long landing page under the layer keeps the
 * browser's scrollbar, and moving it scrolls only what is hidden. The layer itself keeps
 * its own scrolling; the page gets its previous styles back when the layer closes.
 */
export function useLockPageScroll(active = true) {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined;
    const { documentElement: html, body } = document;
    const before = [html.style.overflow, body.style.overflow];
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    return () => {
      [html.style.overflow, body.style.overflow] = before;
    };
  }, [active]);
}
