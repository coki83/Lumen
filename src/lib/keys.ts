// Whether there is a real keyboard on this desk.
//
// Nothing in a browser can ask Windows what is plugged in, and a keyboard that is never used looks
// exactly like one that is not there. What can be known is whether anyone has typed on this PC:
// one real key press, and Lumen stops offering the on-screen keys. That answer is remembered, so a
// desk keeps its behaviour between runs and a living room never has to prove itself twice.
import { useEffect, useState } from 'react';

const REMEMBER = 'lumen.typed';

let typed = (() => {
  try {
    return localStorage.getItem(REMEMBER) === '1';
  } catch {
    return false;
  }
})();
const listeners = new Set<(v: boolean) => void>();
let watching = false;

function sawTyping() {
  if (typed) return;
  typed = true;
  try { localStorage.setItem(REMEMBER, '1'); } catch { /* private window: this run still counts */ }
  for (const l of listeners) l(true);
}

function watch() {
  if (watching) return;
  watching = true;
  window.addEventListener('keydown', (e) => {
    // Only a person at a keyboard: a key Lumen itself sent is not trusted, and the modifiers a
    // remote or a controller tool sends on their own say nothing about a keyboard being there.
    if (!e.isTrusted) return;
    if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
    sawTyping();
  }, { capture: true });
}

/** True once somebody has typed on this PC, at any point Lumen has been open. */
export function useRealKeyboard(): boolean {
  const [has, setHas] = useState(typed);
  useEffect(() => {
    watch();
    listeners.add(setHas);
    setHas(typed);
    return () => { listeners.delete(setHas); };
  }, []);
  return has;
}

/** For tests and for a player who wants the on-screen keys back: forgets that anyone ever typed. */
export function forgetTyping(): void {
  typed = false;
  try { localStorage.removeItem(REMEMBER); } catch { /* nothing to forget */ }
  for (const l of listeners) l(false);
}
