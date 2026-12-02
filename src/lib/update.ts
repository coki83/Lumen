// Lumen keeping itself up to date, from the renderer's side.
//
// The main process does the work; this is one shared copy of what it last said, so the Settings
// panel and the sidebar notice always agree with each other.
import { useEffect, useState } from 'react';
import type { UpdateState } from '../../shared/types';
import { api } from './api';

let shared: UpdateState | undefined;
const listeners = new Set<(s: UpdateState) => void>();
let wired = false;

function spread(s: UpdateState) {
  shared = s;
  for (const l of listeners) l(s);
}

/** What the updater is doing, and the four things a player can ask it to do. */
export function useUpdate(): {
  state: UpdateState | undefined;
  check(): void;
  download(): void;
  install(): void;
  hold(): void;
} {
  const [state, setState] = useState<UpdateState | undefined>(shared);
  useEffect(() => {
    listeners.add(setState);
    if (!wired) {
      wired = true;
      api.updateState().then(spread).catch(() => undefined);
      api.onUpdate(spread);
    }
    return () => { listeners.delete(setState); };
  }, []);
  return {
    state,
    check: () => void api.checkForUpdate().then(spread).catch(() => undefined),
    download: () => void api.downloadUpdate().then(spread).catch(() => undefined),
    install: () => void api.installUpdate().catch(() => undefined),
    hold: () => void api.holdUpdate().then(spread).catch(() => undefined)
  };
}

/** A download speed or a size, in the shortest form that still means something. */
export function rate(bytesPerSecond?: number): string {
  if (!bytesPerSecond || bytesPerSecond < 1) return '';
  const mb = bytesPerSecond / 1024 / 1024;
  return mb >= 1 ? `${mb.toFixed(1)} MB/s` : `${Math.round(bytesPerSecond / 1024)} KB/s`;
}
