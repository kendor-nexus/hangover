import { useEffect } from 'react';

/** Keeps the screen on while the component is mounted, where the browser has Wake Lock (F6.10). */
export function useWakeLock(): void {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const request = async () => {
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        // Closed while the request was on its way.
        if (stopped) void sentinel.release();
        else lock = sentinel;
      } catch {
        // Refused, for instance with a low battery: the screen then dims as usual.
      }
    };
    // The browser releases the lock when the page is hidden; take it again when it returns.
    const visible = () => {
      if (document.visibilityState === 'visible' && !stopped && (!lock || lock.released)) {
        void request();
      }
    };
    void request();
    document.addEventListener('visibilitychange', visible);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', visible);
      void lock?.release();
    };
  }, []);
}
