// The background that follows your controller.
//
// Plug in a PlayStation pad and Lumen plays the background you chose for PlayStation; plug in an
// Xbox pad and it plays an Xbox one. Nothing is shipped with Lumen: every video here is a file the
// player picked themselves, copied into Lumen's own folder, so what plays is whatever they own.
import { useEffect, useState } from 'react';
import type { PadVideo, Settings } from '../../shared/types';
import { api } from './api';
import { padBrand, type PadBrand } from './gamepad';

export type PadVideoSets = { playstation: PadVideo[]; xbox: PadVideo[]; nintendo: PadVideo[]; other: PadVideo[] };
const NONE: PadVideoSets = { playstation: [], xbox: [], nintendo: [], other: [] };

// Asked for once per run of the app and shared by every caller: the folder is read in the main
// process, which caches it there too.
let asked: Promise<PadVideoSets> | undefined;
function askOnce(): Promise<PadVideoSets> {
  asked ??= api
    .bundledPadVideos()
    .then((s) => ({ ...NONE, ...s }))
    .catch(() => NONE);
  return asked;
}

/** The backgrounds that came with Lumen, grouped by make. Empty until the first answer arrives. */
export function useBundledPadVideos(): PadVideoSets {
  const [sets, setSets] = useState<PadVideoSets>(NONE);
  useEffect(() => {
    let live = true;
    askOnce().then((s) => { if (live) setSets(s); });
    return () => { live = false; };
  }, []);
  return sets;
}

/**
 * What is actually available for a make: the videos that came with Lumen first, then the player's
 * own. A player who wants only their own files can turn the bundled ones off per make.
 */
export function padVideosFor(
  make: keyof PadVideoSets,
  chosen: Settings['padVideos'],
  bundled: PadVideoSets,
  hide?: Settings['padVideosHideBundled']
): PadVideo[] {
  const mine = (chosen?.[make] ?? []).filter((v) => v?.url);
  const theirs = hide?.[make] ? [] : (bundled[make] ?? []).filter((v) => v?.url);
  return [...theirs, ...mine];
}

/**
 * Which make of controller is in front, watched cheaply: the connect and disconnect events do the
 * work, and a slow poll catches a pad that only announces itself after its first button press.
 * `usePadInfo` would do this too, but it also asks Windows for battery levels, which this does not
 * need and which costs a PowerShell run.
 */
export function usePadBrand(): PadBrand | '' {
  const [brand, setBrand] = useState<PadBrand | ''>('');
  useEffect(() => {
    const read = () => {
      const first = [...(navigator.getGamepads?.() ?? [])].find((p): p is Gamepad => !!p?.connected);
      setBrand(first ? padBrand(first.id) : '');
    };
    read();
    window.addEventListener('gamepadconnected', read);
    window.addEventListener('gamepaddisconnected', read);
    const t = window.setInterval(read, 4000);
    return () => {
      window.removeEventListener('gamepadconnected', read);
      window.removeEventListener('gamepaddisconnected', read);
      window.clearInterval(t);
    };
  }, []);
  return brand;
}

/**
 * The video to play for the controller in front, or nothing when that make has none chosen and
 * there is no fallback. With several videos for one make, a different one comes up each time a
 * controller is plugged in, so a set of six does not become one that is seen every evening.
 */
export function usePadWallpaper(
  mode: Settings['background'],
  videos: Settings['padVideos'],
  hide?: Settings['padVideosHideBundled']
): string | undefined {
  const brand = usePadBrand();
  const bundled = useBundledPadVideos();
  const [roll, setRoll] = useState(() => Math.floor(Math.random() * 1000));
  useEffect(() => { setRoll(Math.floor(Math.random() * 1000)); }, [brand]);
  if (mode !== 'pad') return undefined;
  const mine = padVideosFor(brand || 'other', videos, bundled, hide);
  // No controller, or none for this one: whatever is set as the fallback.
  const list = mine.length ? mine : padVideosFor('other', videos, bundled, hide);
  return list.length ? list[roll % list.length].url : undefined;
}
