// The background that follows your controller.
//
// Plug in a PlayStation pad and Lumen plays the background you chose for PlayStation; plug in an
// Xbox pad and it plays an Xbox one. Nothing is shipped with Lumen: every video here is a file the
// player picked themselves, copied into Lumen's own folder, so what plays is whatever they own.
import { useEffect, useState } from 'react';
import type { Settings } from '../../shared/types';
import { padBrand, type PadBrand } from './gamepad';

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
export function usePadWallpaper(mode: Settings['background'], videos: Settings['padVideos']): string | undefined {
  const brand = usePadBrand();
  const [roll, setRoll] = useState(() => Math.floor(Math.random() * 1000));
  useEffect(() => { setRoll(Math.floor(Math.random() * 1000)); }, [brand]);
  if (mode !== 'pad') return undefined;
  const mine = (videos?.[brand || 'other'] ?? []).filter((v) => v?.url);
  // No controller, or none chosen for this one: whatever was set as the fallback.
  const list = mine.length ? mine : (videos?.other ?? []).filter((v) => v?.url);
  return list.length ? list[roll % list.length].url : undefined;
}
