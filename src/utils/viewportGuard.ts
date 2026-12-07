/**
 * Guards against iOS / iPadOS Safari & standalone PWA viewport / hit-testing drift:
 * - Never shrinks `#root` while the software keyboard is open (keeps full-screen editor layout intact).
 * - After the keyboard closes (`focusout` or visualViewport height recovery), resets scroll offsets
 *   and—in iOS standalone/fullscreen PWA mode—forces a synchronous reflow on `#root` so WebKit
 *   re-measures the full-screen viewport and re-syncs `position: fixed` hit-test coordinates
 *   without unmounting React or losing WebGL/Canvas contexts.
 */

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    // Non-text inputs do not open the software keyboard
    if (
      type === 'checkbox' ||
      type === 'radio' ||
      type === 'range' ||
      type === 'file' ||
      type === 'button' ||
      type === 'submit' ||
      type === 'reset' ||
      type === 'color' ||
      type === 'hidden'
    ) {
      return false;
    }
    return true;
  }
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (el as HTMLElement).isContentEditable === true;
}

export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches
    );
  } catch {
    return false;
  }
}

let maxViewportHeight = 0;
let isDispatchingSyntheticResize = false;
let activePointerCount = 0;
let lastProgrammaticScrollAt = 0;

function hasViewportDrift(): boolean {
  if (typeof window === 'undefined') return false;
  const vv = window.visualViewport;
  if (
    window.scrollX !== 0 ||
    window.scrollY !== 0 ||
    (document.documentElement?.scrollTop ?? 0) !== 0 ||
    (document.documentElement?.scrollLeft ?? 0) !== 0 ||
    (document.body?.scrollTop ?? 0) !== 0 ||
    (document.body?.scrollLeft ?? 0) !== 0
  ) {
    return true;
  }
  if (vv) {
    if (Math.abs(vv.offsetTop) > 0.5 || Math.abs(vv.offsetLeft) > 0.5) return true;
    if (typeof vv.scale === 'number' && vv.scale > 1.01) return true;
  }
  if (maxViewportHeight > 0 && maxViewportHeight - window.innerHeight > 4) {
    return true;
  }
  return false;
}

function forceStandaloneViewportReflow(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (!isStandalonePWA()) return;
  if (isEditableElement(document.activeElement) || activePointerCount > 0) return;

  const root = document.getElementById('root');
  if (!root) return;

  // Preserve inner scroll positions (e.g. SideWindow / PluginPanel scroll lists)
  const scrollables: Array<[HTMLElement, number, number]> = [];
  const all = root.querySelectorAll<HTMLElement>('*');
  for (let i = 0; i < all.length; i++) {
    const node = all[i];
    if (node.scrollTop !== 0 || node.scrollLeft !== 0) {
      scrollables.push([node, node.scrollTop, node.scrollLeft]);
    }
  }

  const prevDisplay = root.style.display;
  root.style.display = 'none';
  // Synchronous reflow without an intervening paint forces WebKit in iOS standalone PWA
  // to recompute the layout/visual viewport height and position:fixed hit-test layers.
  void document.documentElement.offsetHeight;
  root.style.display = prevDisplay;
  void root.offsetHeight;

  for (const [node, top, left] of scrollables) {
    node.scrollTop = top;
    node.scrollLeft = left;
  }

  // Notify canvas/overlay listeners (e.g. TouchEffectLayer) to refresh cached rects
  isDispatchingSyntheticResize = true;
  try {
    window.dispatchEvent(new Event('resize'));
  } finally {
    isDispatchingSyntheticResize = false;
  }
}

export function resetViewportScroll(force = false): void {
  if (typeof window === 'undefined') return;
  try {
    const drift = hasViewportDrift();
    if (!force && !drift) return;

    window.scrollTo(0, 0);
    if (document.documentElement) {
      document.documentElement.scrollTop = 0;
      document.documentElement.scrollLeft = 0;
    }
    if (document.body) {
      document.body.scrollTop = 0;
      document.body.scrollLeft = 0;
    }

    const vv = window.visualViewport;
    if (force || (vv && (Math.abs(vv.offsetTop) > 0.5 || Math.abs(vv.offsetLeft) > 0.5))) {
      lastProgrammaticScrollAt = performance.now();
      window.scrollTo(0, 1);
      window.scrollTo(0, 0);
    }

    if (isStandalonePWA() && (force || hasViewportDrift())) {
      forceStandaloneViewportReflow();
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

  maxViewportHeight = window.innerHeight;
  let lastVvHeight = window.visualViewport?.height ?? window.innerHeight;
  let wasEditing = false;
  let needsPostKeyboardHeal = false;
  let rafId = 0;
  const timers = new Set<number>();

  const clearTimers = () => {
    for (const id of timers) {
      window.clearTimeout(id);
    }
    timers.clear();
  };

  const resetIfNotEditing = (force = false) => {
    if (isEditableElement(document.activeElement)) return;
    resetViewportScroll(force);
  };

  const scheduleReset = () => {
    if (isDispatchingSyntheticResize) return;
    if (performance.now() - lastProgrammaticScrollAt < 60) return;
    if (rafId !== 0) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      if (!isEditableElement(document.activeElement)) {
        if (!wasEditing && !needsPostKeyboardHeal) {
          maxViewportHeight = window.innerHeight;
        } else {
          maxViewportHeight = Math.max(maxViewportHeight, window.innerHeight);
        }
        resetIfNotEditing(false);
      }
    });
  };

  const scheduleSettleResets = (forceInitialHeal = false) => {
    clearTimers();
    scheduleReset();
    const delays = forceInitialHeal ? [90, 220, 450] : [60, 180, 360];
    for (let i = 0; i < delays.length; i++) {
      const delay = delays[i];
      const isForceStep = forceInitialHeal && (i === 1 || i === 2);
      const id = window.setTimeout(() => {
        timers.delete(id);
        if (isEditableElement(document.activeElement)) return;
        // On the first post-keyboard pass (220ms) always force-heal in PWA mode;
        // on the later pass (450ms) force-heal only if still needed (e.g. slow keyboard animation).
        const shouldForce =
          isForceStep && (i === 1 ? needsPostKeyboardHeal : needsPostKeyboardHeal || hasViewportDrift());
        resetIfNotEditing(shouldForce);
        if (i === 1 && !hasViewportDrift()) {
          needsPostKeyboardHeal = false;
        }
        if (i === 2) {
          needsPostKeyboardHeal = false;
        }
        maxViewportHeight = Math.max(maxViewportHeight, window.innerHeight);
      }, delay);
      timers.add(id);
    }
  };

  const onFocusIn = (e: FocusEvent) => {
    if (isEditableElement(e.target as Element | null)) {
      wasEditing = true;
      needsPostKeyboardHeal = true;
      // Never interfere with the viewport while the user is actively typing
      clearTimers();
    }
  };

  const onFocusOut = (e: FocusEvent) => {
    if (wasEditing || isEditableElement(e.target as Element | null)) {
      wasEditing = false;
      needsPostKeyboardHeal = true;
      scheduleSettleResets(true);
    }
  };

  const onVisualViewportResize = () => {
    if (isDispatchingSyntheticResize) return;
    const vv = window.visualViewport;
    if (!vv) {
      scheduleReset();
      return;
    }
    const prevH = lastVvHeight;
    const nextH = vv.height;
    lastVvHeight = nextH;

    // Detect software keyboard dismissal via visualViewport height jump
    // (covers iPadOS "hide keyboard" key when focusout is delayed or skipped)
    if (nextH - prevH > 80 && !isEditableElement(document.activeElement)) {
      needsPostKeyboardHeal = true;
      scheduleSettleResets(true);
      return;
    }
    scheduleReset();
  };

  const onOrientationChange = () => {
    // Reset tracked max height for the new orientation (and re-sync after settle)
    maxViewportHeight = window.innerHeight;
    needsPostKeyboardHeal = false;
    scheduleSettleResets(isStandalonePWA());
    window.setTimeout(() => {
      if (!isEditableElement(document.activeElement)) {
        maxViewportHeight = window.innerHeight;
      }
    }, 150);
  };

  const onVisibilityChange = () => {
    if (!document.hidden) {
      scheduleSettleResets(false);
    }
  };

  resetIfNotEditing(false);

  const vv = window.visualViewport;
  vv?.addEventListener('resize', onVisualViewportResize);
  vv?.addEventListener('scroll', scheduleReset);
  window.addEventListener('resize', scheduleReset, { passive: true });
  window.addEventListener('scroll', scheduleReset, { passive: true });
  window.addEventListener('orientationchange', onOrientationChange);
  const onPointerDownTrack = () => { activePointerCount++; };
  const onPointerUpTrack = () => { activePointerCount = Math.max(0, activePointerCount - 1); };
  const onPointerResetTrack = () => { activePointerCount = 0; };
  window.addEventListener('pointerdown', onPointerDownTrack, true);
  window.addEventListener('pointerup', onPointerUpTrack, true);
  window.addEventListener('pointercancel', onPointerUpTrack, true);
  window.addEventListener('blur', onPointerResetTrack);
  const onPassiveSettle = () => scheduleSettleResets(false);
  window.addEventListener('pageshow', onPassiveSettle);
  window.addEventListener('focus', onPassiveSettle);
  document.addEventListener('visibilitychange', onVisibilityChange);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);

  return () => {
    installed = false;
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    clearTimers();
    vv?.removeEventListener('resize', onVisualViewportResize);
    vv?.removeEventListener('scroll', scheduleReset);
    window.removeEventListener('resize', scheduleReset);
    window.removeEventListener('scroll', scheduleReset);
    window.removeEventListener('orientationchange', onOrientationChange);
    window.removeEventListener('pointerdown', onPointerDownTrack, true);
    window.removeEventListener('pointerup', onPointerUpTrack, true);
    window.removeEventListener('pointercancel', onPointerUpTrack, true);
    window.removeEventListener('blur', onPointerResetTrack);
    window.removeEventListener('pageshow', onPassiveSettle);
    window.removeEventListener('focus', onPassiveSettle);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
  };
}
