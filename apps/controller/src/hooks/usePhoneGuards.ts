import { useCallback, useEffect, useRef, useState } from 'react';

interface ScreenOrientationWithLock {
  lock?: (orientation: 'landscape' | 'portrait' | 'any') => Promise<void>;
  unlock?: () => void;
}

/** Why `enterLockdown()` did or did not take over the screen. */
export type LockdownResult =
  | 'fullscreen'
  | 'already-fullscreen'
  | 'unsupported'
  | 'denied';

export interface PhoneGuardsState {
  wakeLockSupported: boolean;
  wakeLockActive: boolean;
  isFullscreen: boolean;
  orientationLocked: boolean;
  isPortrait: boolean;
  /** False on iPhone Safari and on any page inside a frame that blocks fullscreen. */
  fullscreenSupported: boolean;
  /** True when opened from the home screen (display-mode or old iOS flag). */
  isStandalone: boolean;
  enterLockdown: (orientation?: 'landscape' | 'any') => Promise<LockdownResult>;
  exitLockdown: () => Promise<void>;
  toggleLockdown: (orientation?: 'landscape' | 'any') => Promise<void>;
}

export function getEdgeClearance(): number {
  return 24;
}

export function isPortraitOrientation(width: number, height: number): boolean {
  return height >= width;
}

interface HistoryGuardTarget {
  pushState?: (data: unknown, unused: string, url?: string | URL | null) => void;
  addEventListener: (type: string, listener: EventListener) => void;
  removeEventListener: (type: string, listener: EventListener) => void;
  state?: unknown;
}

export function installHistoryGuard(
  target: HistoryGuardTarget,
  onLeave: () => void,
): () => void {
  try {
    const url = typeof window !== 'undefined' ? window.location.href : undefined;
    target.pushState?.({ pulseArenaGuard: true }, '', url);
  } catch {}
  const guard = (_event: Event) => onLeave();
  target.addEventListener('popstate', guard);
  return () => target.removeEventListener('popstate', guard);
}

/**
 * Mitigates mobile controller quirks:
 * - Screen Wake Lock (`navigator.wakeLock`) with auto re-acquire on tab resume
 * - Fullscreen + `screen.orientation.lock` inside user gestures
 * - Accidental pinch-zoom, long-press context menus, and rubber-band scrolling
 */
export function usePhoneGuards(options: {
  active: boolean;
  strictTouchLock: boolean;
  onPopStateLeave?: () => void;
}): PhoneGuardsState {
  const { active, strictTouchLock, onPopStateLeave } = options;

  const wakeSentinelRef = useRef<WakeLockSentinel | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [orientationLocked, setOrientationLocked] = useState(false);
  const [isPortrait, setIsPortrait] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(orientation: portrait)').matches
      : false
  );

  const wakeLockSupported =
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    typeof navigator.wakeLock?.request === 'function';

  // iPhone Safari has no Fullscreen API, so borderless play needs the home-screen PWA.
  const fullscreenSupported =
    typeof document !== 'undefined' && document.fullscreenEnabled === true;

  const isStandalone = (() => {
    if (typeof window === 'undefined') return false;
    const iosStandalone =
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    let displayMode = false;
    try {
      displayMode =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches;
    } catch {
      displayMode = false;
    }
    return iosStandalone || displayMode;
  })();

  const requestWakeLock = useCallback(async () => {
    if (!active || !wakeLockSupported || document.visibilityState !== 'visible') return;
    if (wakeSentinelRef.current && !wakeSentinelRef.current.released) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      wakeSentinelRef.current = sentinel;
      setWakeLockActive(true);
      sentinel.addEventListener('release', () => {
        if (wakeSentinelRef.current === sentinel) {
          wakeSentinelRef.current = null;
        }
        setWakeLockActive(false);
      });
    } catch {
      setWakeLockActive(false);
    }
  }, [active, wakeLockSupported]);

  const releaseWakeLock = useCallback(async () => {
    const current = wakeSentinelRef.current;
    wakeSentinelRef.current = null;
    setWakeLockActive(false);
    if (current && !current.released) {
      try {
        await current.release();
      } catch {
        // Ignore already released sentinel
      }
    }
  }, []);

  useEffect(() => {
    if (!active) {
      void releaseWakeLock();
      return;
    }

    void requestWakeLock();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      void releaseWakeLock();
    };
  }, [active, releaseWakeLock, requestWakeLock]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(orientation: portrait)');
    const sync = () => setIsPortrait(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!active || !onPopStateLeave || typeof window === 'undefined') return;
    return installHistoryGuard(
      {
        pushState: (data, unused, url) => window.history.pushState(data, unused, url),
        addEventListener: (type, listener) => window.addEventListener(type, listener),
        removeEventListener: (type, listener) => window.removeEventListener(type, listener),
      },
      onPopStateLeave
    );
  }, [active, onPopStateLeave]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleFsChange = () => {
      const nextFs = Boolean(document.fullscreenElement);
      setIsFullscreen(nextFs);
      if (!nextFs) {
        setOrientationLocked(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Block accidental long-press menus, iOS pinch-zoom gestures, and background rubber-band scroll
  useEffect(() => {
    if (!active) return;

    const handleContextMenu = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      e.preventDefault();
    };

    const handleGesture = (e: Event) => {
      e.preventDefault();
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!strictTouchLock) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-scrollable="true"], input, textarea, select')) return;
      e.preventDefault();
    };

    window.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('gesturestart', handleGesture as EventListener);
    window.addEventListener('gesturechange', handleGesture as EventListener);
    document.addEventListener('touchmove', handleTouchMove, { passive: false });

    return () => {
      window.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('gesturestart', handleGesture as EventListener);
      window.removeEventListener('gesturechange', handleGesture as EventListener);
      document.removeEventListener('touchmove', handleTouchMove);
    };
  }, [active, strictTouchLock]);

  const enterLockdown = useCallback(
    async (orientation: 'landscape' | 'any' = 'landscape'): Promise<LockdownResult> => {
      await requestWakeLock();

      if (!fullscreenSupported) {
        // Nothing to request (iPhone Safari, sandboxed frame). The caller shows the PWA tip.
        return 'unsupported';
      }

      let result: LockdownResult = 'already-fullscreen';
      if (!document.fullscreenElement) {
        const root = document.documentElement;
        if (typeof root.requestFullscreen !== 'function') return 'unsupported';
        try {
          await root.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
          setIsFullscreen(true);
          result = 'fullscreen';
        } catch {
          try {
            await root.requestFullscreen();
            setIsFullscreen(true);
            result = 'fullscreen';
          } catch {
            // The gesture was rejected or the OS refused; report it instead of failing silently.
            return 'denied';
          }
        }
      }

      const orientApi = (screen?.orientation ?? null) as ScreenOrientationWithLock | null;
      if (orientation === 'landscape' && orientApi && typeof orientApi.lock === 'function') {
        try {
          await orientApi.lock('landscape');
          setOrientationLocked(true);
        } catch {
          setOrientationLocked(false);
        }
      }

      return result;
    },
    [fullscreenSupported, requestWakeLock]
  );

  const exitLockdown = useCallback(async () => {
    const orientApi = (screen?.orientation ?? null) as ScreenOrientationWithLock | null;
    if (orientApi && typeof orientApi.unlock === 'function') {
      try {
        orientApi.unlock();
      } catch {
        // Ignore unsupported unlock
      }
    }
    setOrientationLocked(false);

    if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore exit error
      }
    }
    setIsFullscreen(false);
  }, []);

  const toggleLockdown = useCallback(
    async (orientation: 'landscape' | 'any' = 'landscape') => {
      if (isFullscreen || orientationLocked) {
        await exitLockdown();
      } else {
        await enterLockdown(orientation);
      }
    },
    [enterLockdown, exitLockdown, isFullscreen, orientationLocked]
  );

  useEffect(() => {
    if (!active && (isFullscreen || orientationLocked)) {
      void exitLockdown();
    }
  }, [active, exitLockdown, isFullscreen, orientationLocked]);

  return {
    wakeLockSupported,
    wakeLockActive,
    isFullscreen,
    orientationLocked,
    isPortrait,
    fullscreenSupported,
    isStandalone,
    enterLockdown,
    exitLockdown,
    toggleLockdown,
  };
}
