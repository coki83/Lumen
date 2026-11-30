// Work that only happens while somebody is looking.
//
// Lumen is often left open for days behind a game or in another window. Anything on a timer there
// is work nobody asked for: a reading of the drives, a request for headlines, a loop over the
// controllers. Every repeating job in the app goes through here, which stops it the moment the
// window is out of sight and catches it up when the window comes back.
import { useEffect, useRef } from 'react';

function visible(): boolean {
  return typeof document === 'undefined' || !document.hidden;
}

/**
 * Runs `job` now and every `ms` after that, but only while the window is on screen. Coming back to
 * a hidden window runs it once straight away, so what you see is never stale.
 */
export function useWhileVisible(job: () => void, ms: number, deps: unknown[] = []): void {
  const held = useRef(job);
  held.current = job;
  useEffect(() => {
    let timer = 0;
    const run = () => { if (visible()) held.current(); };
    const start = () => {
      window.clearInterval(timer);
      timer = window.setInterval(run, ms);
    };
    run();
    start();
    const onShow = () => {
      if (!visible()) return;
      run();   // catch up on whatever changed while nobody was looking
      start(); // and start the clock again from now, not mid-interval
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

/** True while the window is on screen, for loops that run themselves. */
export function isAwake(): boolean {
  return visible();
}
