// The selected game's trailer, playing silently behind it. It waits until the selection rests on
// a game for a moment, so scrolling through a row fetches nothing, then fades in over the still
// artwork once the first frames are ready. If anything fails the artwork simply stays.
import { useEffect, useRef, useState } from 'react';
import type { Trailer as TrailerInfo } from '../../shared/types';
import { api } from '../lib/api';
import { useLumen } from '../lib/store';
import { useAppActive } from '../lib/focus';
import { canPlayDash, playDash } from '../lib/dash';

const known = new Map<string, TrailerInfo | null>();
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

export function Trailer({ gameId, delay = 1200, height = 720, className = '' }: { gameId?: string; delay?: number; height?: number; className?: string }) {
  const on = useTrailersOn();
  const [info, setInfo] = useState<TrailerInfo | null>(null);
  const [shown, setShown] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const active = useAppActive();
  const saverUp = useSaverUp();
  const mayPlay = active && !saverUp;
  const mayPlayRef = useRef(mayPlay);
  mayPlayRef.current = mayPlay;

  // Find the trailer once the selection has settled.
  useEffect(() => {
    setInfo(null);
    setShown(false);
    if (!on || !gameId) return;
    let live = true;
    const t = setTimeout(async () => {
      let tr = known.get(gameId);
      if (tr === undefined) {
        tr = await api.gameTrailer!(gameId).catch(() => null);
        known.set(gameId, tr);
      }
      if (live) setInfo(tr);
    }, known.has(gameId) ? Math.min(delay, 500) : delay);
    return () => { live = false; clearTimeout(t); };
  }, [gameId, on, delay]);

  // Stream it.
  useEffect(() => {
    const v = video.current;
    if (!v || !info) return;
    const showIt = () => setShown(true);
    v.addEventListener('playing', showIt, { once: true });
    const stop = playDash(v, info.dash, { height, maxSeconds: 90, skipSeconds: 6, mayPlay: () => mayPlayRef.current, onError: () => setShown(false) });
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
