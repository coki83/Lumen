// Lumen updating itself.
//
// New versions are the GitHub releases of this repository: electron-updater reads `latest.yml`
// from the newest release, compares it with the version in package.json, downloads the installer
// in the background and hands it to Windows when the player says so. Nothing is installed behind
// their back; Lumen only ever asks.
//
// This works in an installed copy (the NSIS installer). A portable exe and the unzipped folder
// build have nowhere to install to, so they are told to download the new version from the release
// page instead. There is no update server of our own: the releases are the whole mechanism.
import { app } from 'electron';
import type { UpdateState } from '../shared/types';

const RELEASES = 'https://github.com/coki83/Lumen/releases/latest';
// Once six hours after the first check, which is enough for an app that is often left running.
const EVERY = 6 * 60 * 60 * 1000;

let state: UpdateState = { phase: 'idle', version: app.getVersion(), releases: RELEASES, canInstall: false };
let tell: (s: UpdateState) => void = () => undefined;
let timer: NodeJS.Timeout | undefined;
let started = false;

function set(patch: Partial<UpdateState>) {
  state = { ...state, ...patch };
  tell(state);
}

/**
 * Whether this copy can replace itself. electron-updater needs the file the NSIS installer leaves
 * beside the app; without it a download would succeed and then have nothing to run.
 */
function installable(): boolean {
  try {
    // app.isPackaged is false while developing, and a portable or unpacked copy has no
    // app-update.yml, which is what electron-updater looks for.
    if (!app.isPackaged) return false;
    const fs = require('node:fs') as typeof import('node:fs');
    const path = require('node:path') as typeof import('node:path');
    return fs.existsSync(path.join(process.resourcesPath ?? '', 'app-update.yml'));
  } catch {
    return false;
  }
}

/** The updater itself, loaded only when it is going to be used. */
function updater() {
  // electron-updater is CommonJS and pulls in a lot; requiring it lazily keeps startup quick.
  const { autoUpdater } = require('electron-updater') as typeof import('electron-updater');
  autoUpdater.autoDownload = false; // the player decides; a download can be hundreds of megabytes
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  return autoUpdater;
}

export function updateState(): UpdateState {
  return state;
}

/** Starts the checks and keeps the window posted. Safe to call once, from app ready. */
export function watchForUpdates(send: (s: UpdateState) => void, auto: boolean): void {
  tell = send;
  set({ canInstall: installable() });
  if (started) return;
  started = true;
  if (!state.canInstall) return; // nothing to wire up: a check could only ever point at the page
  const up = updater();
  up.on('checking-for-update', () => set({ phase: 'checking', error: undefined }));
  up.on('update-available', (info) => set({ phase: 'available', newVersion: info.version, notes: notesOf(info.releaseNotes), error: undefined }));
  up.on('update-not-available', () => set({ phase: 'current', checkedAt: Date.now(), error: undefined }));
  up.on('download-progress', (p) => set({ phase: 'downloading', percent: Math.round(p.percent), perSecond: p.bytesPerSecond }));
  up.on('update-downloaded', (info) => set({ phase: 'ready', newVersion: info.version, percent: 100 }));
  up.on('error', (e) => set({ phase: state.phase === 'downloading' ? 'available' : 'idle', error: plain(e) }));
  if (auto) {
    void check();
    timer = setInterval(() => void check(), EVERY);
    timer.unref?.();
  }
}

/** Turns the six-hourly check on or off without a restart. */
export function autoUpdates(on: boolean): void {
  if (!state.canInstall) return;
  if (on && !timer) {
    void check();
    timer = setInterval(() => void check(), EVERY);
    timer.unref?.();
  }
  if (!on && timer) {
    clearInterval(timer);
    timer = undefined;
  }
}

export async function check(): Promise<UpdateState> {
  if (!state.canInstall) return state;
  try {
    await updater().checkForUpdates();
  } catch (e) {
    set({ phase: 'idle', error: plain(e) });
  }
  return state;
}

export async function download(): Promise<UpdateState> {
  if (!state.canInstall || state.phase === 'downloading' || state.phase === 'ready') return state;
  set({ phase: 'downloading', percent: 0, error: undefined });
  try {
    await updater().downloadUpdate();
  } catch (e) {
    set({ phase: 'available', error: plain(e) });
  }
  return state;
}

/** Closes Lumen and runs the installer. Windows reopens Lumen when it is done. */
export function installNow(): void {
  if (state.phase !== 'ready') return;
  // isSilent false so the installer's own progress is visible; isForceRunAfter brings Lumen back.
  setImmediate(() => updater().quitAndInstall(false, true));
}

/** Release notes arrive as HTML or as a list of releases; the UI wants a short piece of text. */
function notesOf(n: unknown): string | undefined {
  const text = Array.isArray(n) ? n.map((r) => String((r as { note?: string }).note ?? '')).join('\n') : typeof n === 'string' ? n : '';
  const plainText = text.replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return plainText ? plainText.slice(0, 600) : undefined;
}

/** A reason a person can act on, rather than a stack trace. */
function plain(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ETIMEDOUT|getaddrinfo/i.test(msg)) return 'Could not reach GitHub. Check your internet connection and try again.';
  if (/404/.test(msg)) return 'There are no releases to update from yet.';
  if (/ENOSPC/i.test(msg)) return 'There is not enough room on the drive for the download.';
  if (/EPERM|EACCES/i.test(msg)) return 'Windows would not let Lumen write the update. Try running it again, or install it by hand from the releases page.';
  return msg.replace(/^Error:\s*/, '') || 'The update failed.';
}
