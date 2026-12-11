// Is Lumen the window you are looking at right now?
//
// A game that starts over Big Screen does not hide Lumen's window, it only takes the focus,
// so `document.hidden` stays false. Everything that should go quiet behind a game (the music,
// the live wallpaper) asks here instead.
import { useEffect, useState } from 'react';
import { api } from './api';

let active = typeof document === 'undefined' ? true : !document.hidden && document.hasFocus();
/** A game Lumen started is in front. Set by the main process, cleared when Lumen is in front again. */
let away = false;
const listeners = new Set<(on: boolean) => void>();

function set(on: boolean) {
  if (away) on = false;
  if (on === active) return;
  active = on;
  for (const l of listeners) l(on);
}

if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => set(!document.hidden));
  window.addEventListener('blur', () => set(false));
  document.addEventListener('visibilitychange', () => set(!document.hidden && document.hasFocus()));
}

/**
 * While a game runs Lumen should cost it nothing: every CSS animation stops (see
 * `html[data-away]` in the styles), every video pauses, and controller presses are not Lumen's.
 */
const awayListeners = new Set<(on: boolean) => void>();

function goAway(on: boolean) {
  if (away !== on) for (const l of awayListeners) l(on);
  away = on;
  const root = document.documentElement;
  if (on) root.dataset.away = '1';
  else delete root.dataset.away;
  for (const v of document.querySelectorAll('video')) {
    if (on) { if (!v.paused) { v.dataset.wasPlaying = '1'; v.pause(); } }
    else if (v.dataset.wasPlaying) { delete v.dataset.wasPlaying; v.play().catch(() => undefined); }
  }
  set(on ? false : !document.hidden && document.hasFocus());
}

if (typeof window !== 'undefined') api.onAway?.(goAway);

/** True while a game Lumen started is in front of it. */
export function isAway(): boolean {
  return away;
}

export function isAppActive(): boolean {
  return active;
}

export function useAppActive(): boolean {
  const [on, setOn] = useState(active);
  useEffect(() => {
    setOn(active);
    listeners.add(setOn);
    return () => { listeners.delete(setOn); };
  }, []);
  return on;
}

/** True while a game Lumen started is in front, as state, for work that should stop for the game. */
export function useAway(): boolean {
  const [on, setOn] = useState(away);
  useEffect(() => {
    setOn(away);
    awayListeners.add(setOn);
    return () => { awayListeners.delete(setOn); };
  }, []);
  return on;
}
