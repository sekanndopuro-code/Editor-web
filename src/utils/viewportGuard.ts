/**
 * Guards against iOS / iPadOS Safari & PWA viewport drift where:
 * - Opening/closing the software keyboard leaves `window.scrollY` or `visualViewport.offsetTop`
 *   non-zero, shifting `position: fixed` hit-testing out of sync with the painted screen
 *   (making the lower portion of the screen unresponsive and offsetting touch coordinates).
 * - Toolbar transitions, rotation, or background resume leave `position: fixed; inset: 0`
 *   misaligned with the actual visible viewport.
 */

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (el as HTMLElement).isContentEditable === true;
}

export function resetViewportScroll(): void {
  if (typeof window === 'undefined') return;
  try {
    if (window.scrollX !== 0 || window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
    if (document.documentElement) {
      if (document.documentElement.scrollTop !== 0) document.documentElement.scrollTop = 0;
      if (document.documentElement.scrollLeft !== 0) document.documentElement.scrollLeft = 0;
    }
    if (document.body) {
      if (document.body.scrollTop !== 0) document.body.scrollTop = 0;
      if (document.body.scrollLeft !== 0) document.body.scrollLeft = 0;
    }
  } catch {
    /* ignore */
  }
}

let installed = false;

export function installViewportGuard(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  if (installed) {
    return () => {};
  }
  installed = true;

  let rafId = 0;
  const timers = new Set<number>();
  let lastTop = '';
  let lastLeft = '';
  let lastWidth = '';
  let lastHeight = '';

  const applyVars = () => {
    const editing = isEditableElement(document.activeElement);
    const vv = window.visualViewport;

    if (!editing) {
      if (
        window.scrollX !== 0 ||
        window.scrollY !== 0 ||
        (vv && (Math.abs(vv.offsetTop) > 0.5 || Math.abs(vv.offsetLeft) > 0.5))
      ) {
        resetViewportScroll();
      }
    }

    const latestVv = window.visualViewport;
    const rawW = latestVv ? latestVv.width : window.innerWidth;
    const rawH = latestVv ? latestVv.height : window.innerHeight;
    if (rawW < 32 || rawH < 32) return;

    const topPx = `${latestVv ? Math.max(0, Math.round(latestVv.offsetTop)) : 0}px`;
    const leftPx = `${latestVv ? Math.max(0, Math.round(latestVv.offsetLeft)) : 0}px`;
    const widthPx = `${Math.round(rawW)}px`;
    const heightPx = `${Math.round(rawH)}px`;

    const style = document.documentElement.style;
    if (topPx !== lastTop) {
      style.setProperty('--vv-top', topPx);
      lastTop = topPx;
    }
    if (leftPx !== lastLeft) {
      style.setProperty('--vv-left', leftPx);
      lastLeft = leftPx;
    }
    if (widthPx !== lastWidth) {
      style.setProperty('--vv-width', widthPx);
      lastWidth = widthPx;
    }
    if (heightPx !== lastHeight) {
      style.setProperty('--vv-height', heightPx);
      lastHeight = heightPx;
    }
  };

  const scheduleSync = () => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      applyVars();
    });
  };

  const scheduleSettleResets = () => {
    scheduleSync();
    for (const delay of [60, 180, 360]) {
      const id = window.setTimeout(() => {
        timers.delete(id);
        applyVars();
      }, delay);
      timers.add(id);
    }
  };

  const onWindowScroll = () => {
    if (!isEditableElement(document.activeElement)) {
      resetViewportScroll();
    }
    scheduleSync();
  };

  const onVisibilityChange = () => {
    if (!document.hidden) {
      scheduleSettleResets();
    }
  };

  applyVars();

  const vv = window.visualViewport;
  vv?.addEventListener('resize', scheduleSync);
  vv?.addEventListener('scroll', scheduleSync);
  window.addEventListener('resize', scheduleSync, { passive: true });
  window.addEventListener('scroll', onWindowScroll, { passive: true });
  window.addEventListener('orientationchange', scheduleSettleResets);
  window.addEventListener('pageshow', scheduleSettleResets);
  window.addEventListener('focus', scheduleSettleResets);
  document.addEventListener('visibilitychange', onVisibilityChange);
  document.addEventListener('focusin', scheduleSync);
  document.addEventListener('focusout', scheduleSettleResets);

  return () => {
    installed = false;
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    for (const id of timers) {
      window.clearTimeout(id);
    }
    timers.clear();
    vv?.removeEventListener('resize', scheduleSync);
    vv?.removeEventListener('scroll', scheduleSync);
    window.removeEventListener('resize', scheduleSync);
    window.removeEventListener('scroll', onWindowScroll);
    window.removeEventListener('orientationchange', scheduleSettleResets);
    window.removeEventListener('pageshow', scheduleSettleResets);
    window.removeEventListener('focus', scheduleSettleResets);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    document.removeEventListener('focusin', scheduleSync);
    document.removeEventListener('focusout', scheduleSettleResets);
  };
}
