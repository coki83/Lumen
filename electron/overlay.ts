import { BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { perfSample, startPerf, stopPerf } from './perf';
import type { Settings } from '../shared/types';

/**
 * The performance overlay.
 *
 * A window cannot draw inside somebody else's game: that takes injecting a library into it, which
 * Lumen does not do. What it can do is lay a transparent, click-through window over the screen and
 * keep it above everything, which is how this works. That covers a game running borderless (what
 * most games now default to) and anything on the desktop. A game in **exclusive** full screen owns
 * the display outright and nothing outside it can appear, Lumen included; the overlay is still
 * there, it is simply behind the game until you alt-tab. Windows' own Game Bar has the same limit.
 *
 * The window never takes focus, never appears in the task bar and passes every click through, so
 * it cannot get in the way of what you are playing.
 */

let overlay: BrowserWindow | null = null;
let timer: NodeJS.Timeout | null = null;

export function overlayOpen(): boolean {
  return !!overlay && !overlay.isDestroyed();
}

export async function showOverlay(settings: Settings) {
  if (overlayOpen()) { tune(settings); return; }
  const area = screen.getPrimaryDisplay().workArea;
  overlay = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  // Above everything, including other programs' always-on-top windows.
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Every click goes to whatever is underneath.
  overlay.setIgnoreMouseEvents(true, { forward: false });
  overlay.on('closed', () => { overlay = null; });

  const dev = process.env.VITE_DEV_SERVER_URL;
  if (dev) await overlay.loadURL(`${dev}overlay.html`);
  else await overlay.loadFile(path.join(__dirname, '..', '..', 'dist', 'overlay.html'));
  if (!overlayOpen()) return;
  overlay.showInactive();
  tune(settings);
  startPerf();
  tick(settings);
}

/** Sends the look across, and restarts the clock at the asked-for pace. */
function tune(settings: Settings) {
  overlay?.webContents.send('perf:look', {
    level: settings.overlayLevel ?? 'graphs',
    corner: settings.overlayCorner ?? 'tl',
    scale: settings.overlayScale ?? 1,
    accent: settings.accent || ''
  });
  if (timer) clearInterval(timer);
  const every = Math.max(250, Math.min(5000, (settings.overlayEvery ?? 1) * 1000));
  timer = setInterval(() => tick(settings), every);
}

function tick(settings: Settings) {
  if (!overlayOpen()) return;
  overlay!.webContents.send('perf:sample', perfSample(settings.overlayFps !== false));
}

export function hideOverlay() {
  if (timer) clearInterval(timer);
  timer = null;
  stopPerf();
  if (overlayOpen()) overlay!.close();
  overlay = null;
}

/** Called when settings change while it is up, so a new corner or size lands straight away. */
export function refreshOverlay(settings: Settings) {
  if (overlayOpen()) tune(settings);
}
