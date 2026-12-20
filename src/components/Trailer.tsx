// The selected game's trailer, playing silently behind it. It starts as soon as a game is
// selected (a 150 ms pause only skips games the stick flies past), and fades in over the still
// artwork once the first frames are ready. If anything fails the artwork simply stays.
import { useEffect, useRef, useState } from 'react';
import type { Trailer as TrailerInfo } from '../../shared/types';
import { api } from '../lib/api';
import { useLumen } from '../lib/store';
import { useAway } from '../lib/focus';
import { canPlayDash, playDash } from '../lib/dash';

const known = new Map<string, TrailerInfo | null>();

/** What happened to the last trailer Lumen tried, shown under the setting so a missing trailer can be explained. */
export interface TrailerStatus { gameId?: string; state: 'off' | 'nocodec' | 'none' | 'loading' | 'playing' | 'error'; detail?: string }
let status: TrailerStatus = { state: 'off' };
const statusListeners = new Set<(s: TrailerStatus) => void>();
function setStatus(s: TrailerStatus) {
  status = s;
  for (const l of statusListeners) l(s);
}
export function useTrailerStatus(): TrailerStatus {
  const [s, set] = useState(status);
  useEffect(() => { set(status); statusListeners.add(set); return () => { statusListeners.delete(set); }; }, []);
  return s;
}

/** Plays while Lumen is on screen: not behind a game, not minimized, not under the screensaver. Window focus
 *  does not matter, because a controller drives Lumen without the window ever having the keyboard focus. */
function usePageVisible(): boolean {
  const [on, set] = useState(() => !document.hidden);
  useEffect(() => {
    const f = () => set(!document.hidden);
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  return on;
}
let saver = false;
const saverListeners = new Set<(on: boolean) => void>();
/** The screensaver covers everything, so nothing behind it should keep decoding video. */
export function setSaverUp(on: boolean) {
  saver = on;
  for (const l of saverListeners) l(on);
}

function useSaverUp(): boolean {
  const [on, setOn] = useState(saver);
  useEffect(() => {
    setOn(saver);
    saverListeners.add(setOn);
    return () => { saverListeners.delete(setOn); };
  }, []);
  return on;
}

/** Whether trailers play at all: the setting, Reduce motion, and a player that can decode them. */
export function useTrailersOn(): boolean {
  const { settings } = useLumen();
  return settings.trailers !== false && !settings.reduceMotion && canPlayDash() && !!api.gameTrailer;
}

export function Trailer({ gameId, delay = 150, height = 720, className = '' }: { gameId?: string; delay?: number; height?: number; className?: string }) {
  const on = useTrailersOn();
  const lumen = useLumen();
  const lumenRef = useRef(lumen);
  lumenRef.current = lumen;
  const [info, setInfo] = useState<TrailerInfo | null>(null);
  const [shown, setShown] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const away = useAway();
  const visible = usePageVisible();
  const saverUp = useSaverUp();
  const mayPlay = !away && visible && !saverUp;
  const mayPlayRef = useRef(mayPlay);
  mayPlayRef.current = mayPlay;

  // Find the trailer for the game just selected.
  useEffect(() => {
    setInfo(null);
    setShown(false);
    if (!gameId) return;
    if (!on) {
      const { settings } = lumenRef.current;
      setStatus({ gameId, state: settings.trailers === false || settings.reduceMotion ? 'off' : 'nocodec' });
      return;
    }
    let live = true;
    setStatus({ gameId, state: 'loading' });
    const t = setTimeout(async () => {
      let tr = known.get(gameId);
      if (tr === undefined) {
        tr = await api.gameTrailer!(gameId).catch(() => null);
        known.set(gameId, tr);
      }
      if (!live) return;
      if (!tr) setStatus({ gameId, state: 'none' });
      setInfo(tr);
    }, delay);
    return () => { live = false; clearTimeout(t); };
  }, [gameId, on, delay]);

  // Stream it.
  useEffect(() => {
    const v = video.current;
    if (!v || !info) return;
    const showIt = () => { setShown(true); setStatus({ gameId, state: 'playing' }); };
    v.addEventListener('playing', showIt, { once: true });
    const stop = playDash(v, info.dash, {
      height, maxSeconds: 90, skipSeconds: 6, mayPlay: () => mayPlayRef.current,
      onError: (e) => { setShown(false); setStatus({ gameId, state: 'error', detail: e instanceof Error ? e.message : String(e) }); }
    });
    return () => { v.removeEventListener('playing', showIt); stop(); };
  }, [info, height]);

  // Hold still while a game, another window or the screensaver is in front.
  useEffect(() => {
    const v = video.current;
    if (!v || !info) return;
    if (!mayPlay) v.pause();
    else if (v.readyState >= 2 && v.paused) v.play().catch(() => undefined);
  }, [mayPlay, info]);

  if (!on || !info) return null;
  return <video ref={video} className={`trailer ${shown ? 'on' : ''} ${className}`} muted playsInline disablePictureInPicture aria-hidden />;
}
