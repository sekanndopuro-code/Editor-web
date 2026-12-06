// TouchEffect.swift equivalent overlay: non-blocking white expanding rings on touch down + red translucent circles while held.
import React, { useEffect, useRef } from 'react';

interface Ring {
  x: number;
  y: number;
  startMs: number;
}

interface ActiveTouch {
  x: number;
  y: number;
  pointerType: string;
  lastSeenMs: number;
}

const RING_DURATION_MS = 320;
const RING_START_RADIUS = 10;
const RING_END_RADIUS = 42;
const HOLD_DOT_RADIUS = 18;
// Failsafe against iPadOS Safari dropping pointerup/pointercancel on multi-touch or system gestures
const STALE_TOUCH_MS = 12_000;

export const TouchEffectLayer: React.FC<{
  enabled: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  dprCap?: number;
}> = ({ enabled, containerRef, dprCap = 2 }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas) return;

    const releaseCanvas = () => {
      if (canvas.width !== 0 || canvas.height !== 0) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };

    if (!enabled) {
      releaseCanvas();
      return;
    }

    const activeTouches = new Map<number, ActiveTouch>();
    const rings: Ring[] = [];
    let rafId = 0;
    let cachedRect = { left: 0, top: 0, width: 1, height: 1 };
    let cachedDpr = 1;

    const syncMetrics = () => {
      const rect = canvas.getBoundingClientRect();
      cachedRect = {
        left: rect.left,
        top: rect.top,
        width: Math.max(1, rect.width),
        height: Math.max(1, rect.height),
      };
      const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      cachedDpr = Math.max(1, Math.min(rawDpr, dprCap));
      const w = Math.max(1, Math.round(cachedRect.width * cachedDpr));
      const h = Math.max(1, Math.round(cachedRect.height * cachedDpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    const ensureFreshRect = () => {
      const rect = canvas.getBoundingClientRect();
      if (
        Math.abs(rect.left - cachedRect.left) > 0.5 ||
        Math.abs(rect.top - cachedRect.top) > 0.5 ||
        Math.abs(rect.width - cachedRect.width) > 0.5 ||
        Math.abs(rect.height - cachedRect.height) > 0.5
      ) {
        syncMetrics();
      }
    };

    const toLocal = (e: PointerEvent): { x: number; y: number } => ({
      x: e.clientX - cachedRect.left,
      y: e.clientY - cachedRect.top,
    });

    const draw = () => {
      rafId = 0;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(cachedDpr, 0, 0, cachedDpr, 0, 0);
      ctx.clearRect(0, 0, cachedRect.width, cachedRect.height);

      const now = performance.now();

      // Prune any stale touch pointers whose pointerup/pointercancel was dropped by Safari
      for (const [id, pt] of activeTouches) {
        if (now - pt.lastSeenMs > STALE_TOUCH_MS) {
          activeTouches.delete(id);
        }
      }

      // White expanding ring on pointer down
      let keep = 0;
      for (let i = 0; i < rings.length; i++) {
        const ring = rings[i];
        const elapsed = now - ring.startMs;
        if (elapsed >= RING_DURATION_MS) continue;
        rings[keep++] = ring;
        const t = Math.max(0, Math.min(1, elapsed / RING_DURATION_MS));
        const ease = 1 - Math.pow(1 - t, 2);
        const r = RING_START_RADIUS + (RING_END_RADIUS - RING_START_RADIUS) * ease;
        const alpha = 0.9 * (1 - t);
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      rings.length = keep;

      // Red translucent circle while pressed
      for (const pt of activeTouches.values()) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, HOLD_DOT_RADIUS, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 59, 48, 0.45)';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(255, 110, 100, 0.72)';
        ctx.stroke();
      }

      // Keep animating only while expanding rings are alive; static held dots redraw on pointermove/up
      if (rings.length > 0) {
        rafId = requestAnimationFrame(draw);
      }
    };

    const scheduleDraw = () => {
      if (rafId === 0) {
        rafId = requestAnimationFrame(draw);
      }
    };

    const clearAllTouches = () => {
      if (activeTouches.size === 0 && rings.length === 0) return;
      activeTouches.clear();
      rings.length = 0;
      scheduleDraw();
    };

    const onPointerDown = (e: PointerEvent) => {
      ensureFreshRect();
      const pt = toLocal(e);
      const now = performance.now();
      activeTouches.set(e.pointerId, {
        x: pt.x,
        y: pt.y,
        pointerType: e.pointerType,
        lastSeenMs: now,
      });
      rings.push({ x: pt.x, y: pt.y, startMs: now });
      scheduleDraw();
    };

    const onPointerMove = (e: PointerEvent) => {
      const existing = activeTouches.get(e.pointerId);
      if (!existing) return;
      const pt = toLocal(e);
      existing.x = pt.x;
      existing.y = pt.y;
      existing.lastSeenMs = performance.now();
      scheduleDraw();
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (!activeTouches.has(e.pointerId)) return;
      activeTouches.delete(e.pointerId);
      scheduleDraw();
    };

    // Definitive iPadOS Safari leak guard: when no fingers remain on the screen, purge all touch pointers
    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.touches.length > 0) return;
      let removed = false;
      for (const [id, pt] of activeTouches) {
        if (pt.pointerType === 'touch') {
          activeTouches.delete(id);
          removed = true;
        }
      }
      if (removed) scheduleDraw();
    };

    const onVisibilityChange = () => {
      if (document.hidden) clearAllTouches();
    };

    const onViewportSync = () => {
      syncMetrics();
      if (rings.length > 0 || activeTouches.size > 0) scheduleDraw();
    };

    const ro = new ResizeObserver(onViewportSync);
    ro.observe(canvas);
    if (container) ro.observe(container);
    syncMetrics();

    const vv = window.visualViewport;
    // Listen on window so portal overlays (e.g. TestStartDialog on document.body) also show touch effects
    window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointerEnd, { capture: true, passive: true });
    window.addEventListener('pointercancel', onPointerEnd, { capture: true, passive: true });
    window.addEventListener('touchend', onTouchEndOrCancel, { capture: true, passive: true });
    window.addEventListener('touchcancel', onTouchEndOrCancel, { capture: true, passive: true });
    window.addEventListener('blur', clearAllTouches);
    window.addEventListener('pagehide', clearAllTouches);
    window.addEventListener('resize', onViewportSync, { passive: true });
    window.addEventListener('scroll', onViewportSync, { passive: true });
    vv?.addEventListener('resize', onViewportSync);
    vv?.addEventListener('scroll', onViewportSync);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('pointerup', onPointerEnd, { capture: true });
      window.removeEventListener('pointercancel', onPointerEnd, { capture: true });
      window.removeEventListener('touchend', onTouchEndOrCancel, { capture: true });
      window.removeEventListener('touchcancel', onTouchEndOrCancel, { capture: true });
      window.removeEventListener('blur', clearAllTouches);
      window.removeEventListener('pagehide', clearAllTouches);
      window.removeEventListener('resize', onViewportSync);
      window.removeEventListener('scroll', onViewportSync);
      vv?.removeEventListener('resize', onViewportSync);
      vv?.removeEventListener('scroll', onViewportSync);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      activeTouches.clear();
      rings.length = 0;
      releaseCanvas();
    };
  }, [enabled, containerRef, dprCap]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        top: 'var(--vv-top, 0px)',
        left: 'var(--vv-left, 0px)',
        width: 'var(--vv-width, 100%)',
        height: 'var(--vv-height, 100%)',
        pointerEvents: 'none',
        zIndex: 9999,
      }}
    />
  );
};
