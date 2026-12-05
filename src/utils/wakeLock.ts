// Screen Wake Lock manager (reference-counted by tag, auto-reacquires on visibility restore).
// Keeps the display awake during chart playback and TestPlay on phones/tablets.

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

const activeTags = new Set<string>();
let sentinel: WakeLockSentinelLike | null = null;
let requesting = false;
let visibilityBound = false;

async function requestIfNeeded(): Promise<void> {
  if (activeTags.size === 0 || requesting) return;
  if (sentinel && !sentinel.released) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  if (typeof navigator === 'undefined') return;

  const wl = (navigator as unknown as NavigatorWithWakeLock).wakeLock;
  if (!wl || typeof wl.request !== 'function') return;

  requesting = true;
  try {
    const lock = await wl.request('screen');
    if (activeTags.size === 0) {
      await lock.release().catch(() => {});
      return;
    }
    sentinel = lock;
    lock.addEventListener?.('release', () => {
      if (sentinel === lock) {
        sentinel = null;
      }
    });
  } catch {
    // Ignore unsupported / low-battery / background rejection
  } finally {
    requesting = false;
  }
}

function releaseIfIdle(): void {
  if (activeTags.size > 0 || !sentinel) return;
  const lock = sentinel;
  sentinel = null;
  void lock.release().catch(() => {});
}

function ensureVisibilityListener(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && activeTags.size > 0) {
      void requestIfNeeded();
    }
  });
}

export function acquireWakeLock(tag: string): void {
  ensureVisibilityListener();
  activeTags.add(tag);
  void requestIfNeeded();
}

export function releaseWakeLock(tag: string): void {
  activeTags.delete(tag);
  releaseIfIdle();
}
