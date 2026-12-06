/**
 * Guards against iOS / iPadOS Safari & PWA scroll/viewport drift where closing the
 * software keyboard, rotating, or resuming from background leaves `window.scrollY`
 * or `visualViewport.offsetTop` non-zero (shifting fixed-element hit-testing without
 * shrinking or breaking the full-screen editor layout).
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
    const vv = window.visualViewport;
    const hasDrift =
      window.scrollX !== 0 ||
      window.scrollY !== 0 ||
      (document.documentElement?.scrollTop ?? 0) !== 0 ||
      (document.body?.scrollTop ?? 0) !== 0 ||
      (vv !== null && vv !== undefined && (Math.abs(vv.offsetTop) > 0.5 || Math.abs(vv.offsetLeft) > 0.5));

    if (!hasDrift) return;

    window.scrollTo(0, 0);
    if (document.documentElement) {
      document.documentElement.scrollTop = 0;
      document.documentElement.scrollLeft = 0;
    }
    if (document.body) {
      document.body.scrollTop = 0;
      document.body.scrollLeft = 0;
    }

    // iOS/iPadOS Safari sometimes ignores scrollTo(0, 0) when it thinks scrollY is already 0
    // even though visualViewport.offsetTop is stuck > 0; nudging by 1px forces WebKit to re-sync.
    if (vv && (Math.abs(vv.offsetTop) > 0.5 || Math.abs(vv.offsetLeft) > 0.5)) {
      window.scrollTo(0, 1);
      window.scrollTo(0, 0);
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

  const resetIfNotEditing = () => {
    if (isEditableElement(document.activeElement)) return;
    resetViewportScroll();
  };

  const scheduleReset = () => {
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      resetIfNotEditing();
    });
  };

  const scheduleSettleResets = () => {
    scheduleReset();
    for (const delay of [60, 180, 360]) {
      const id = window.setTimeout(() => {
        timers.delete(id);
        resetIfNotEditing();
      }, delay);
      timers.add(id);
    }
  };

  const onVisibilityChange = () => {
    if (!document.hidden) {
      scheduleSettleResets();
    }
  };

  resetIfNotEditing();

  const vv = window.visualViewport;
  vv?.addEventListener('resize', scheduleReset);
  vv?.addEventListener('scroll', scheduleReset);
  window.addEventListener('resize', scheduleReset, { passive: true });
  window.addEventListener('scroll', scheduleReset, { passive: true });
  window.addEventListener('orientationchange', scheduleSettleResets);
  window.addEventListener('pageshow', scheduleSettleResets);
  window.addEventListener('focus', scheduleSettleResets);
  document.addEventListener('visibilitychange', onVisibilityChange);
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
    vv?.removeEventListener('resize', scheduleReset);
    vv?.removeEventListener('scroll', scheduleReset);
    window.removeEventListener('resize', scheduleReset);
    window.removeEventListener('scroll', scheduleReset);
    window.removeEventListener('orientationchange', scheduleSettleResets);
    window.removeEventListener('pageshow', scheduleSettleResets);
    window.removeEventListener('focus', scheduleSettleResets);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    document.removeEventListener('focusout', scheduleSettleResets);
  };
}
