// The "Library trailers" screensaver: the trailers of games in your library, one after another,
// silent, with the game's name in a corner. Each plays up to 45 seconds. Games with no trailer
// are skipped; if none of them has one (offline, or nothing on Steam), `onNone` hands the screen
// back to a space scene.
import { useEffect, useRef, useState } from 'react';
import type { Game } from '../../shared/types';
import { api } from '../lib/api';
import { useLumen } from '../lib/store';
import { titleOf } from '../lib/library';
import { useAppActive } from '../lib/focus';
import { canPlayDash, playDash } from '../lib/dash';

const CLIP_S = 45;
const shuffle = <T,>(a: T[]) => { const o = [...a]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; };

export function SaverTrailers({ onNone }: { onNone(): void }) {
  const { library } = useLumen();
  const video = useRef<HTMLVideoElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [shown, setShown] = useState(false);
  const active = useAppActive();
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    const v = video.current;
    if (!v || !api.gameTrailer || !canPlayDash()) return onNone();
    // Installed games first, so the screen shows what you can play tonight.
    const pool = [...shuffle(library.games.filter((g) => g.installed && !g.overrides.hidden)), ...shuffle(library.games.filter((g) => !g.installed && !g.overrides.hidden))].slice(0, 60);
    let i = 0, misses = 0, played = 0;
    let stop: (() => void) | undefined;
    let dead = false;
    let pending: Game | null = null;
    const next = async () => {
      stop?.(); stop = undefined;
      setShown(false);
      while (!dead) {
        if (!pool.length || misses >= pool.length) { if (!played) onNone(); return; }
        const g = pool[i++ % pool.length];
        const tr = await api.gameTrailer!(g.id).catch(() => null);
        if (dead) return;
        if (!tr) { misses++; continue; }
        misses = 0;
        pending = g;
        stop = playDash(v, tr.dash, { height: 720, maxSeconds: CLIP_S, skipSeconds: 6, loop: false, mayPlay: () => activeRef.current, onError: () => { misses++; void next(); } });
        return;
      }
    };
    const onPlaying = () => { played++; setGame(pending); setShown(true); };
    const onEnded = () => { setShown(false); setTimeout(() => !dead && void next(), 900); };
    v.addEventListener('playing', onPlaying);
    v.addEventListener('ended', onEnded);
    void next();
    return () => { dead = true; stop?.(); v.removeEventListener('playing', onPlaying); v.removeEventListener('ended', onEnded); };
    // The pool is taken once per screensaver; a library change mid-night doesn't restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (!active) v.pause();
    else if (v.readyState >= 2 && v.paused && !v.ended) v.play().catch(() => undefined);
  }, [active]);

  return (
    <>
      <video ref={video} className={`saver-trailer ${shown ? 'on' : ''}`} muted playsInline disablePictureInPicture aria-hidden />
      {game && <div className={`saver-trailer-name ${shown ? 'on' : ''}`}>{titleOf(game)}</div>}
    </>
  );
}
