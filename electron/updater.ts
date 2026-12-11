// Lumen updating itself.
//
// New versions are the GitHub releases of this repository: electron-updater reads `latest.yml`
// from the newest release, compares it with the version in package.json and downloads the
// installer in the background.
//
// Left to itself, Lumen keeps itself up to date: a new version is downloaded as soon as it is
// found and installed shortly after, with a countdown the player can stop and a "Not now" button.
// Two things are never interrupted, because an update is never worth losing: a game started from
// Lumen, and a download a launcher is in the middle of. While either is going on the new version
// waits and is installed when Lumen is next closed. Turning the second switch off puts the
// download and the install back on the two buttons.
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
/** Whether Lumen downloads and installs a new version on its own. */
let selfInstall = true;
/** Asked before a restart: true while a game or a launcher download must not be interrupted. */
let busy: () => boolean = () => false;
let countdown: NodeJS.Timeout | undefined;

/** How long the player has to stop a restart that Lumen decided on by itself. */
const GRACE = 20;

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
  // Downloading is driven from here rather than by electron-updater's own flag, so that the same
  // code path runs whether the player pressed Download or Lumen decided on its own.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  return autoUpdater;
}

export function updateState(): UpdateState {
  return state;
}

/** Starts the checks and keeps the window posted. Safe to call once, from app ready. */
export function watchForUpdates(send: (s: UpdateState) => void, auto: boolean, opts?: { selfInstall?: boolean; busy?: () => boolean }): void {
  tell = send;
  if (opts?.busy) busy = opts.busy;
  if (opts?.selfInstall !== undefined) selfInstall = opts.selfInstall;
  set({ canInstall: installable(), selfInstall });
  if (started) return;
  started = true;
  if (!state.canInstall) return; // nothing to wire up: a check could only ever point at the page
  const up = updater();
  up.on('checking-for-update', () => set({ phase: 'checking', error: undefined }));
  up.on('update-available', (info) => {
    set({ phase: 'available', newVersion: info.version, notes: notesOf(info.releaseNotes), error: undefined });
    // Found on its own, fetched on its own: the player sees a progress bar, not a question.
    if (selfInstall) void download();
  });
  up.on('update-not-available', () => set({ phase: 'current', checkedAt: Date.now(), error: undefined }));
  up.on('download-progress', (p) => set({ phase: 'downloading', percent: Math.round(p.percent), perSecond: p.bytesPerSecond }));
  up.on('update-downloaded', (info) => {
    set({ phase: 'ready', newVersion: info.version, percent: 100 });
    if (selfInstall) restartSoon();
  });
  up.on('error', (e) => {
    stopCountdown();
    set({ phase: state.phase === 'downloading' ? 'available' : 'idle', error: plain(e) });
  });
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

/** Turns self-installing on or off while Lumen is running. */
export function selfInstalling(on: boolean): void {
  selfInstall = on;
  if (!on) stopCountdown();
  set({ selfInstall: on });
  // Switched on while a version is already sitting there: carry on from wherever it got to.
  if (on && state.phase === 'available') void download();
  else if (on && state.phase === 'ready') restartSoon();
}

function stopCountdown(): void {
  if (countdown) clearInterval(countdown);
  countdown = undefined;
  if (state.restartIn !== undefined) set({ restartIn: undefined });
}

/**
 * Restart into the new version, after a countdown the player can stop. A game started from Lumen,
 * or a launcher part way through a download, is never interrupted: the installer is already set to
 * run when Lumen is next closed, so in that case Lumen says so and leaves it at that.
 */
function restartSoon(): void {
  if (!selfInstall || state.phase !== 'ready' || countdown) return;
  if (busy()) {
    set({ restartIn: undefined, waiting: true });
    return;
  }
  set({ restartIn: GRACE, waiting: false });
  countdown = setInterval(() => {
    // Somebody started a game during the countdown: the update can wait until Lumen closes.
    if (busy()) {
      stopCountdown();
      set({ waiting: true });
      return;
    }
    const left = (state.restartIn ?? 0) - 1;
    if (left > 0) return set({ restartIn: left });
    stopCountdown();
    installNow();
  }, 1000);
  countdown.unref?.();
}

/** Stops a restart Lumen decided on by itself. The new version is installed when Lumen next closes. */
export function holdUpdate(): UpdateState {
  stopCountdown();
  if (state.phase === 'ready') set({ waiting: true });
  return state;
}

/** Closes Lumen and runs the installer. Windows reopens Lumen when it is done. */
export function installNow(): void {
  if (state.phase !== 'ready') return;
  // Silent, so none of the setup pages ("Choose Installation Options", Next, Finish) appear: they
  // cannot be worked with a controller, and an update has nothing to ask. The installer keeps the
  // install where it is (all users or just this one), and isForceRunAfter brings Lumen back.
  // An install for all users still gets Windows' own UAC prompt; no program can answer that.
  setImmediate(() => updater().quitAndInstall(true, true));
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
