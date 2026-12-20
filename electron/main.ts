import './net'; // gives every fetch a deadline; must come before anything that uses one
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, net, powerMonitor, protocol, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import type { AccountId, GameOverrides, LibraryState, PadSupport, PlayModes, PowerAction, PulseKind, Settings, SourceId } from '../shared/types';
import { gameInfo } from './info';
import { trailerFor, trailerRequest } from './trailers';
import { accountGames, accountsInfo, signedInIds, signIn, signOut } from './accounts';
import { deals } from './deals';
import { pulse } from './pulse';
import { bundledPadVideos } from './padbg';
import { padBatteries } from './padbattery';
import { stopWatching, watchGameFolder } from './gamewatch';
import { clearSensorLeftovers } from './leftovers';
import { autoUpdates, check as checkUpdate, download as downloadUpdate, holdUpdate, installNow, selfInstalling, updateState, watchForUpdates } from './updater';
import { drives } from './disk';
import { steamFacts, steamItems, steamMatch } from './steamstore';
import { clearDownload, downloads, lastDownloads, noteInstallStarted } from './downloads';
import { padCursor, stopPadCursor } from './cursor';
import { tuckLauncher } from './launcherwin';
import { uninstallGame } from './uninstall';
import { stillInstalled } from './ongone';
import { achievementsFor } from './achievements';
import { launcherIcons } from './icons';
import { downloadsPageName, openDownloadsPage, openLauncherLink } from './handoff';
import { weather } from './weather';
import { couchOpen, couchSetup, couchStatus, registerLink, wantsBig, BIG_ARG } from './couch';
import { onVoice, startVoice, stopVoice, voiceState } from './voice';
import { autoArt, listArt, searchArt } from './art';
import { autoFreeArt, freeArt, lookup, lookupDetails, steamLocalArt } from './scraper';
import { scanAll } from './scanners';
import { measureFolder } from './gamesize';
import { gogArt } from './scanners/gog';
import { normTitle, scanOwned } from './scanners/owned';
import * as store from './store';

const MEDIA_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.avif', '.mp3', '.ogg', '.wav', '.flac', '.m4a', '.opus', '.mp4', '.webm', '.mkv', '.mov']);

protocol.registerSchemesAsPrivileged([
  { scheme: 'lumen-img', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  // Steam's trailer streams, fetched by the main process for the page (see electron/trailers.ts).
  { scheme: 'lumen-trailer', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

/**
 * A slip anywhere in the main process puts Electron's own "A JavaScript error occurred" box on
 * screen, which tells a player nothing and loses whatever they were doing. The error is written to
 * `errors.log` in Lumen's own folder instead, and Lumen carries on.
 */
function noteError(kind: string, e: unknown): void {
  try {
    const where = path.join(app.getPath('userData'), 'errors.log');
    const text = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);
    require('node:fs').appendFileSync(where, `${new Date().toISOString()} ${kind}: ${text}\n\n`);
  } catch {
    // Nothing useful is left to do if even the log cannot be written.
  }
  console.error(kind, e);
}
process.on('uncaughtException', (e) => noteError('uncaught', e));
process.on('unhandledRejection', (e) => noteError('rejected', e));

let win: BrowserWindow | undefined;

/**
 * The window, but only while it is really there.
 *
 * `win` keeps pointing at a BrowserWindow that Windows has already taken apart, and every call on
 * one of those throws "Object has been destroyed", which Electron shows as a crash box. That is
 * easy to walk into while Lumen is closing: an installer, a shortcut or a second click starts
 * Lumen again, the second-instance handler runs, and the window it reaches for is gone. Everything
 * that touches the window goes through here.
 */
function live(): BrowserWindow | undefined {
  return win && !win.isDestroyed() ? win : undefined;
}

/** The same for anything sent to the page, whose webContents can be gone on its own. */
function toPage(channel: string, ...args: unknown[]): void {
  const w = live();
  if (!w || w.webContents.isDestroyed()) return;
  w.webContents.send(channel, ...args);
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => {
  const w = live();
  if (!w) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  // Started again with --bigscreen or lumen://bigscreen (a couch shortcut, OmniConsole, a controller tool).
  if (wantsBig(argv)) goBig();
});

function goBig() {
  const w = live();
  if (!w) return;
  w.setFullScreen(true);
  w.webContents.executeJavaScript("location.hash = 'bigscreen'").catch(() => undefined);
}

/**
 * The icon file for a mark. The window and the taskbar can be told to change icon while Lumen is
 * running, so they follow whichever mark is picked. The icon on the shortcut and in Explorer is a
 * different thing: Windows reads that out of the exe, which is written when the app is built, so
 * it stays the Power mark whatever is chosen here.
 */
function markIcon(style?: string): string {
  const dir = path.join(__dirname, '..', '..', 'build');
  const file = path.join(dir, `icon-${style}.png`);
  return style && /^[a-z]+$/.test(style) && existsSync(file) ? file : path.join(dir, 'icon.png');
}

async function createWindow() {
  const settings = await store.getSettings();
  const big = settings.startInBigScreen || wantsBig(process.argv);
  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0d0b10',
    title: 'Lumen',
    icon: markIcon(settings.logoStyle),
    autoHideMenuBar: true,
    fullscreen: big,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
      webviewTag: true
    }
  });
  // Nothing may reach the window once it has gone; see live().
  win.on('closed', () => { win = undefined; });
  // Lumen is in front again (restored, clicked, alt-tabbed to): it may wake up.
  win.on('focus', () => {
    setAway(false);
    lookForRemoved().catch(() => undefined);
  });
  // However Lumen is brought back (the taskbar, alt-tab, a game closing), Big Screen comes back full screen.
  win.on('restore', () => {
    const w = live();
    if (w && awayWasFull && !w.isFullScreen()) w.setFullScreen(true);
    awayWasFull = false;
  });
  // F11 always toggles full screen, so the window can never get stuck.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      const w = live();
      if (w) w.setFullScreen(!w.isFullScreen());
      e.preventDefault();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  const dev = process.env.VITE_DEV_SERVER_URL;
  if (dev) await win.loadURL(`${dev}${big ? '#bigscreen' : ''}`);
  else await win.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'), { hash: big ? 'bigscreen' : '' });
}

/**
 * Games Lumen started that have not closed yet. The updater asks before restarting into a new
 * version: nobody wants Lumen to close their game to install itself.
 */
let playing = 0;
export const somethingRunning = (): boolean => playing > 0;

/** A launched program that exits sooner than this is taken for a starter, not the game itself. */
const QUICK_EXIT = 60_000;

/** Targets Windows has to open for us: a program cannot be started from one directly. */
const BY_WINDOWS = /\.(lnk|url|bat|cmd)$/i;

/**
 * Why a program would not start, in words rather than a Windows error code, naming the file so the
 * player can see which one Lumen tried. A recomp moved or renamed outside its launcher is the
 * common case, and "ENOENT" tells nobody that.
 */
function whyNot(e: any, target: string): string {
  const code = String(e?.code ?? '');
  const file = target || 'the game';
  if (code === 'ENOENT') return `${file} is not there. Scan the library again, or point this game at its program with the pencil button.`;
  if (code === 'EACCES' || code === 'EPERM') return `Windows would not let Lumen open ${file}. Unblocking the file in its Properties usually clears that.`;
  if (code === 'UNKNOWN' || code === 'EFTYPE') return `Windows could not open ${file}. It may not be a program, or something is holding it.`;
  return `${file}: ${String(e?.message ?? e)}`;
}

/** Pending pulls to the front, so a game that starts can cancel them all. */
let grabs: NodeJS.Timeout[] = [];

/** After handing an install to a launcher, bring Lumen back to the front so it stays the thing you look at. */
function keepFocus() {
  dropGrabs();
  const grab = () => {
    const w = live();
    if (!w || away) return; // a game is in front: never pull Lumen over it
    if (w.isMinimized()) w.restore();
    w.setAlwaysOnTop(true);
    w.show();
    w.focus();
    setTimeout(() => live()?.setAlwaysOnTop(false), 1200);
  };
  grabs = [400, 1500, 3500, 6000].map((ms) => setTimeout(grab, ms));
}

function dropGrabs() {
  for (const t of grabs) clearTimeout(t);
  grabs = [];
}

/**
 * True from the moment a game starts until Lumen is the window in front again. While it is set,
 * nothing in Lumen may come to the front on its own, and the page goes quiet: no controller
 * input, no animation, no video. A game that kept Lumen over it, or shared the GPU with Lumen's
 * moving background, is exactly what Coki saw on 2026-12-11 ("the launcher stays on top and the
 * game lags").
 */
let away = false;
/** Whether Lumen was full screen (Big Screen) when it stepped aside, so it comes back the same way. */
let awayWasFull = false;

function setAway(on: boolean) {
  if (away === on) return;
  away = on;
  // Back in Lumen by hand: whatever game was being watched no longer decides anything.
  if (!on) stopWatching();
  toPage('app:away', on);
}

/**
 * A game has started: get out of its way. Big Screen used to stay full screen behind the game
 * (only a normal window was minimized), and Windows does not always let a newly started game take
 * the front from a full-screen window, so Lumen could stay on top while the game ran under it.
 * Now it always lets go: no always-on-top, no pending pulls, and minimized when that is asked for
 * (it is, by default), full screen or not.
 */
function stepAside(minimize: boolean) {
  dropGrabs();
  const w = live();
  if (!w) return;
  setAway(true);
  w.setAlwaysOnTop(false);
  if (!minimize) return;
  awayWasFull = w.isFullScreen();
  w.minimize();
}

/** The game Lumen started has closed: come back, in Big Screen if that is where it was. */
function comeBackFromGame() {
  const w = live();
  if (!w || !away) return;
  if (w.isMinimized()) w.restore(); // the restore handler puts full screen back
  // Windows does not let a program in the background simply take the front, so Lumen is put on
  // top for a moment. Without that, the window comes back behind whatever else was open, which is
  // how a stray window ended up on screen after a game instead of Lumen.
  w.setAlwaysOnTop(true);
  w.show();
  w.focus();
  w.moveTop();
  setTimeout(() => live()?.setAlwaysOnTop(false), 1200);
  setAway(false);
}

/**
 * Brings Lumen back when the game in `dir` ends, for launches Lumen cannot follow itself: games
 * started through their launcher, shortcuts, and starter programs that quit straight away.
 */
function comeBackWhenFolderEnds(dir: string | undefined) {
  watchGameFolder(dir, () => {
    if (playing === 0) comeBackFromGame();
  });
}

let bigScreenOn = false;
let padWatch: string | null = null;
let padUntil = 0;
/** An uninstall we lent the pad to: it ends when this game stops being installed. */
let padGone: string | null = null;
/** Installs we started: when the launcher really begins downloading, Lumen takes the screen back. */
const comeBack = new Map<string, number>();
let dlTimer: NodeJS.Timeout | null = null;
let dlWas = '';
/** Watches the launchers' own download progress while something is going on, then goes quiet. */
async function pollDownloads(force = false) {
  if (!win || win.isDestroyed()) return;
  const settings = await store.getSettings();
  const installed = await store.installedIds();
  const list = await downloads(settings.customPaths?.steam, installed).catch(() => []);
  const key = JSON.stringify(list.map((d) => [d.gameId, d.state, d.percent, Math.round((d.bytesPerSecond ?? 0) / 100000)]));
  const was = dlWas;
  // The install box has been answered (or too much time has passed): give the mouse back.
  // The pad is lent to the launcher's own window until its box has been answered: for an install
  // that is when bytes start moving, for an uninstall it is when the game is no longer installed.
  const gone = padGone ? !installed.includes(padGone) : false;
  if (padWatch && (list.some((d) => d.gameId === padWatch && d.state !== 'starting') || gone || Date.now() > padUntil)) {
    padWatch = null;
    padGone = null;
    stopPadCursor();
  }
  // The launcher is downloading on its own now, so its window goes down and Lumen comes back up,
  // instead of leaving you looking at Steam. Forgotten after ten minutes if nothing ever started.
  for (const [id, until] of comeBack) {
    if (Date.now() > until) { comeBack.delete(id); continue; }
    const live = list.find((d) => d.gameId === id && d.state !== 'starting');
    if (!live) continue;
    comeBack.delete(id);
    if (settings.stayInLumen === false) continue;
    tuckLauncher(live.source, 8).catch(() => undefined);
    keepFocus();
  }
  if (key !== dlWas || force) {
    dlWas = key;
    toPage('downloads:changed', list);
  }
  // A download that just vanished usually means the game finished installing.
  if (!list.length && was && was !== '[]') doScan().then(broadcast).catch(() => undefined);
  if (dlTimer) clearTimeout(dlTimer);
  // While something is downloading the bar has to move, so it is read often. With nothing going on
  // there is nothing to show, and looking every few seconds for the rest of the day is work nobody
  // asked for: once a minute is enough, and half a minute while Lumen is the window in front.
  //
  // Only a job that is moving needs the fast read. Steam keeps paused and queued updates in its
  // list for days, and those used to hold this at every 1.5 s for as long as Lumen was open,
  // behind games too. A paused or queued row only changes when someone acts on it, and every
  // install or uninstall path calls pollDownloads(true) when that happens.
  const front = !!live()?.isVisible() && !live()?.isMinimized() && !away;
  const idle = front ? 30_000 : 60_000;
  const moving = list.some((d) => d.state === 'downloading' || d.state === 'installing' || d.state === 'starting');
  // Behind a game the bar is not on screen, so it is read far less often: the game gets the disk.
  const busy = moving ? (away ? 10_000 : 1500) : idle;
  dlTimer = setTimeout(() => pollDownloads(), busy);
}

function broadcast(state: LibraryState) {
  toPage('library:changed', state);
}

/** Fill in missing artwork after a scan, without blocking the scan result. */
const hasCover = (g: { art: { cover?: string }; overrides: { art?: { cover?: string } } }) => !!(g.overrides.art?.cover || g.art.cover);
let enriching: Promise<void> | null = null;

/** Fills in artwork after a scan, best source first. Runs once at a time. */
function enrichArt(state: LibraryState, settings: Settings, force = false): Promise<void> {
  if (!enriching) enriching = doEnrich(state, settings, force).finally(() => { enriching = null; });
  return enriching;
}

/**
 * What the Steam store knows about how a game plays: controller support, and whether it is single
 * player, multiplayer or co-op. Games that have neither yet are matched to Steam and then asked
 * about one at a time, gently, because the store page data counts requests.
 */
async function enrichPads(only?: string[]) {
  const games = (await store.getLibrary()).games.filter((g) => (only ? only.includes(g.id) : !g.controller || !g.modes || !g.genres));
  const ids = new Map<string, number>();
  for (const g of games) if (g.source === 'steam' && /^\d+$/.test(g.sourceGameId)) ids.set(g.id, Number(g.sourceGameId));
  const others = games.filter((g) => g.source !== 'steam').slice(0, 400);
  for (let i = 0; i < others.length; i += 4) {
    const batch = others.slice(i, i + 4);
    const found = await Promise.all(batch.map((g) => steamMatch(g.overrides.title || g.title).catch(() => undefined)));
    batch.forEach((g, k) => found[k] && ids.set(g.id, found[k]!));
  }
  if (!ids.size) return;
  const items = await steamItems([...new Set(ids.values())]).catch(() => new Map());
  const pads: { id: string; controller: PadSupport }[] = [];
  const modes: { id: string; modes: PlayModes }[] = [];
  const genres: { id: string; genres: string[] }[] = [];
  const slow: [string, number][] = [];
  for (const [id, appid] of ids) {
    const it = items.get(appid);
    if (it?.controller) pads.push({ id, controller: it.controller });
    if (it?.modes) modes.push({ id, modes: it.modes });
    if (it?.genres) genres.push({ id, genres: it.genres });
    if (!it?.controller || !it?.modes || !it?.genres) slow.push([id, appid]);
  }
  await store.setControllerMany(pads);
  await store.setModesMany(modes);
  await store.setGenresMany(genres);
  if (pads.length || modes.length || genres.length) broadcast(await store.getLibrary());
  // The store page data allows about 200 questions per 5 minutes, so go one at a time and stop early.
  let done = 0;
  for (const [id, appid] of slow.slice(0, 120)) {
    const f = await steamFacts(appid);
    if (f.controller) await store.setControllerMany([{ id, controller: f.controller }]);
    if (f.modes) await store.setModesMany([{ id, modes: f.modes }]);
    // An answered page with no useful genre still counts as looked up, so it is not asked again.
    if (f.genres && !genres.some((x) => x.id === id)) await store.setGenresMany([{ id, genres: f.genres }]);
    if (f.controller || f.modes || f.genres?.length) done++;
    if (done && done % 20 === 0) broadcast(await store.getLibrary());
    await new Promise((r) => setTimeout(r, 1600));
  }
  if (done) broadcast(await store.getLibrary());
}

async function doEnrich(state: LibraryState, settings: Settings, force: boolean) {
  const src = settings.artSources ?? {};
  // 1. Steam: ask the store for each game's current art paths (newer games use hashed file names).
  const steamGames = state.games.filter((g) => g.source === 'steam' && /^\d+$/.test(g.sourceGameId));
  if (steamGames.length) {
    const items = src.steamStore === false ? new Map() : await steamItems(steamGames.map((g) => Number(g.sourceGameId))).catch(() => new Map());
    await store.setScannedArtMany([...items.values()].map((it) => ({ id: `steam:${it.appid}`, art: it.art, replace: true })));
    await store.setControllerMany([...items.values()].filter((it) => it.controller).map((it) => ({ id: `steam:${it.appid}`, controller: it.controller! })));
    await store.setModesMany([...items.values()].filter((it) => it.modes).map((it) => ({ id: `steam:${it.appid}`, modes: it.modes! })));
    await store.setGenresMany([...items.values()].filter((it) => it.genres).map((it) => ({ id: `steam:${it.appid}`, genres: it.genres! })));
    // 2. Steam's own art cache on this PC: always the exact images the Steam client shows, works offline.
    const localArt = src.steamLocal === false ? new Map() : await steamLocalArt(settings.customPaths?.steam).catch(() => new Map());
    await store.setScannedArtMany(
      steamGames.filter((g) => localArt.has(g.sourceGameId)).map((g) => ({ id: g.id, art: localArt.get(g.sourceGameId)!, replace: true }))
    );
    broadcast(await store.getLibrary());
  }
  // 3. Other stores: borrow Steam's art when the same game is on Steam.
  const fresh = async () => (await store.getLibrary()).games;
  let missing = src.steamStore === false ? [] : (await fresh()).filter((g) => g.source !== 'steam' && !hasCover(g));
  const matched: { id: string; appid: number }[] = [];
  for (let i = 0; i < missing.length; i += 4) {
    const batch = missing.slice(i, i + 4);
    const ids = await Promise.all(batch.map((g) => steamMatch(g.overrides.title || g.title).catch(() => undefined)));
    batch.forEach((g, k) => ids[k] && matched.push({ id: g.id, appid: ids[k]! }));
  }
  if (matched.length) {
    const items = await steamItems(matched.map((m) => m.appid)).catch(() => new Map());
    await store.setScannedArtMany(matched.filter((m) => items.has(m.appid)).map((m) => ({ id: m.id, art: items.get(m.appid)!.art })));
    await store.setControllerMany(matched.filter((m) => items.get(m.appid)?.controller).map((m) => ({ id: m.id, controller: items.get(m.appid)!.controller! })));
    await store.setModesMany(matched.filter((m) => items.get(m.appid)?.modes).map((m) => ({ id: m.id, modes: items.get(m.appid)!.modes! })));
    broadcast(await store.getLibrary());
  }
  // 4. Anything still without a cover: free scraper across Steam, Epic and GOG by exact title.
  missing = (await fresh()).filter((g) => !hasCover(g));
  for (let i = 0; i < missing.length; i += 4) {
    const batch = missing.slice(i, i + 4);
    const arts = await Promise.all(batch.map((g) => autoFreeArt(g.overrides.title || g.title, src, force).catch(() => undefined)));
    const ups = batch.map((g, k) => ({ id: g.id, art: arts[k]! })).filter((u) => u.art);
    if (ups.length) await store.setScannedArtMany(ups);
  }
  if (missing.length) broadcast(await store.getLibrary());
  for (const g of state.games) {
    if (g.source === 'gog' && !g.art.hero) {
      const a = await gogArt(g.sourceGameId).catch(() => ({} as any));
      if (a.hero || a.logo) await store.setScannedArt(g.id, a);
    }
  }
  // 5. SteamGridDB, if the user added a key.
  if (settings.steamGridDbKey && settings.autoFetchArt) {
    for (const g of (await fresh()).filter((x) => !hasCover(x))) {
      try {
        const a = await autoArt(settings.steamGridDbKey, g.overrides.title ?? g.title);
        if (a.cover || a.hero || a.logo) await store.setScannedArt(g.id, a);
      } catch {
        break; // bad key or rate limit; try again next scan
      }
    }
  }
  broadcast(await store.getLibrary());
  await enrichPads().catch(() => undefined);
}

let measuring: Promise<void> | null = null;
const SIZE_STALE_MS = 7 * 86400000;

/**
 * Measures the folders of installed games whose launcher gave no size: ones never measured first,
 * then any not measured for a week (games update and grow). Runs once after a scan, never on a
 * timer, one game at a time, and holds still while a game is being played.
 */
function measureSizes(): Promise<void> {
  if (!measuring) measuring = doMeasure().finally(() => { measuring = null; });
  return measuring;
}

async function doMeasure() {
  const now = Date.now();
  const todo = (await store.gamesToMeasure()).filter((g) => !g.at || now - g.at > SIZE_STALE_MS).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  let done = 0;
  for (const g of todo) {
    const bytes = await measureFolder(g.dir, () => away).catch(() => undefined);
    if (bytes === undefined) continue;
    await store.setMeasuredSize(g.id, g.dir, bytes);
    if (++done % 10 === 0) broadcast(await store.getLibrary());
  }
  if (done % 10) broadcast(await store.getLibrary());
}

/** Uninstalls Lumen started, and when to stop waiting for each. */
const leaving = new Map<string, number>();
let leaveTimer: NodeJS.Timeout | null = null;
let leaveScanAt = 0;

/**
 * Follows an uninstall until the game is really gone. The player can sit on the uninstaller's
 * question for minutes, so two scans at fixed times missed most of them and the game stayed in
 * the library as installed until Lumen was restarted. Looking at one folder every few seconds is
 * nearly free; a full scan only runs when the folder has gone (or, for games whose folder Lumen
 * cannot read, at most every 45 s). Stops on its own after 20 minutes.
 */
function watchLeaving(id: string) {
  leaving.set(id, Date.now() + 20 * 60 * 1000);
  if (!leaveTimer) leaveTimer = setTimeout(checkLeaving, 3000);
}

async function checkLeaving() {
  leaveTimer = null;
  let scan = false;
  let blind = false;
  for (const [id, until] of leaving) {
    const g = await store.findGame(id);
    if (!g || !g.installed) { leaving.delete(id); continue; }
    if (g.source === 'manual') {
      // No scan needed: the program is either there or not.
      if ((await stillInstalled(g)) === false) { leaving.delete(id); await store.checkManual(stillInstalled); broadcast(await store.getLibrary()); }
      else if (Date.now() > until) leaving.delete(id);
      continue;
    }
    const there = await stillInstalled(g).catch(() => undefined);
    if (there === false) scan = true;
    else if (there === undefined) blind = true;
    if (Date.now() > until) { leaving.delete(id); scan = true; }
  }
  if (blind && Date.now() - leaveScanAt > 45_000) scan = true;
  if (scan) {
    leaveScanAt = Date.now();
    await doScan().then(broadcast).catch(() => undefined);
  }
  if (leaving.size) leaveTimer = setTimeout(checkLeaving, 4000);
}

let removedCheckAt = 0;
/**
 * Coming back to Lumen after removing a game in Steam or another launcher: if any installed
 * game's folder has gone, scan so it stops showing as installed. Only folders are looked at, and
 * not more than once every half a minute.
 */
async function lookForRemoved() {
  if (Date.now() - removedCheckAt < 30_000 || scanInFlight) return;
  removedCheckAt = Date.now();
  const { games } = await store.getLibrary();
  const verdicts = await Promise.all(games.filter((g) => g.installed).map((g) => stillInstalled(g).catch(() => undefined)));
  if (verdicts.includes(false)) await doScan().then(broadcast);
  // A program added by hand that has come back (a drive plugged in again) shows again.
  else if (await store.checkManual(stillInstalled)) broadcast(await store.getLibrary());
}

let scanInFlight: Promise<LibraryState> | null = null;

/** One scan at a time: the window asks for one at startup and so does main, and a double
 *  scan only makes the launchers work twice. Both callers get the same result. */
function doScan(): Promise<LibraryState> {
  if (!scanInFlight) scanInFlight = runScan().finally(() => { scanInFlight = null; });
  return scanInFlight;
}

async function runScan(): Promise<LibraryState> {
  const settings = await store.getSettings();
  const { games, reports } = await scanAll(settings);
  const owned = await scanOwned(settings, games, await signedInIds());
  // Signed-in accounts give the most complete list, so they go first and win duplicates.
  const acct = await accountGames(settings.enabledSources);
  const ownedIds = new Set(acct.games.map((g) => g.id));
  const acctTitles = new Set(acct.games.map((g) => `${g.source}|${normTitle(g.title)}`));
  owned.games = [...acct.games, ...owned.games.filter((g) => !ownedIds.has(g.id) && !(g.id.startsWith('galaxy:') && acctTitles.has(`${g.source}|${normTitle(g.title)}`)))];
  for (const a of acct.reports) owned.reports.push({ source: a.source, owned: a.owned, error: a.error });
  for (const o of owned.reports) {
    const r = reports.find((x) => x.source === o.source);
    if (r) Object.assign(r, { owned: o.owned, ownedError: o.error });
  }
  // Account lists for EA, Ubisoft and Battle.net use different ids than the installed scan,
  // so drop the ones that are already installed (same launcher, same name).
  const installedTitles = new Set(games.map((g) => `${g.source}|${normTitle(g.title)}`));
  owned.games = owned.games.filter((g) => !(g.sourceGameId.startsWith('acct-') && installedTitles.has(`${g.source}|${normTitle(g.title)}`)));
  await store.checkManual(stillInstalled);
  const state = await store.applyScan(games, owned.games, reports);
  enrichArt(state, settings).catch(() => undefined);
  measureSizes().catch(() => undefined);
  return state;
}

function registerIpc() {
  ipcMain.handle('library:get', () => store.getLibrary());
  ipcMain.handle('downloads:get', async () => {
    pollDownloads(true).catch(() => undefined);
    return lastDownloads();
  });
  ipcMain.handle('downloads:clear', (_e, id: string) => clearDownload(id));
  ipcMain.handle('downloads:open', (_e, source: SourceId) => openDownloadsPage(source));
  ipcMain.handle('downloads:launcher', (_e, source: SourceId) => downloadsPageName(source));
  ipcMain.handle('app:bigscreen', (_e, on: boolean) => { bigScreenOn = on; if (!on) stopPadCursor(); });
  ipcMain.handle('library:scan', () => doScan());

  ipcMain.handle('game:achievements', (_e, id: string) => achievementsFor(id).catch(() => undefined));

  ipcMain.handle('game:uninstall', async (_e, id: string) => {
    const g = await store.findGame(id);
    if (!g) return { ok: false, error: 'Game not found' };
    if (!g.installed) return { ok: false, error: 'That game is not installed' };
    const settings = await store.getSettings();
    const r = await uninstallGame(g);
    // An uninstaller's window is as unreachable with a pad as an install box, so on a TV the
    // controller becomes the mouse for it too, until the game is gone or the player gives up.
    if (r.ok && r.started && bigScreenOn && settings.padCursor !== false) {
      padWatch = g.id;
      padUntil = Date.now() + 5 * 60 * 1000;
      padGone = g.id;
      padCursor(true).catch(() => undefined);
    }
    // The uninstaller takes a while and Lumen is not told when it finishes, so it watches for the
    // game's folder to go, and the game leaves the library as soon as it has.
    if (r.ok) {
      pollDownloads(true).catch(() => undefined);
      watchLeaving(g.id);
    }
    return r;
  });

  ipcMain.handle('game:launch', async (_e, id: string) => {
    const g = await store.findGame(id);
    if (!g) return { ok: false, error: 'Game not found' };
    const settings = await store.getSettings();
    // Not installed: hand off to the owning launcher's install page.
    if (!g.installed && g.source !== 'manual') {
      if (!g.install) return { ok: false, error: 'This game is not installed' };
      // The launcher is already holding this one: its queue is paused, something is ahead of it,
      // or it only downloads at set hours. Asking it to install again changes nothing, so go to
      // the list where it can be started, which is also the only place that button exists.
      const held = lastDownloads().find((d) => d.gameId === g.id && (d.state === 'queued' || d.state === 'paused'));
      if (held) {
        const r = await openDownloadsPage(g.source);
        if (!r.ok) return r;
        keepFocus();
        pollDownloads(true);
        return { ok: true, installing: true, openedDownloads: true };
      }
      const r = await openLauncherLink(g.install.target);
      if (!r.ok) return r;
      // The launcher does the downloading, but the player stays in Lumen: we take focus back
      // and follow the progress ourselves.
      noteInstallStarted(g.id, g.overrides.title || g.title, g.source);
      // Remembered so that the moment the launcher really starts downloading, its window goes
      // down and Lumen comes back up. Nothing is touched before then, because the install box
      // still needs an answer and it belongs to the launcher.
      comeBack.set(g.id, Date.now() + 10 * 60 * 1000);
      // The launcher's install box knows nothing about a controller, so on a TV the controller
      // becomes the mouse until that box is answered. It stops as soon as the download starts.
      if (bigScreenOn && settings.padCursor !== false) {
        padWatch = g.id;
        padUntil = Date.now() + 4 * 60 * 1000;
        padGone = null; // this one ends when bytes move, not when the game disappears
        padCursor(true).catch(() => undefined);
      } else {
        keepFocus(); // on the desktop, keep Lumen in front and let the launcher work behind it
      }
      pollDownloads(true);
      return { ok: true, installing: true };
    }
    const spec = g.overrides.launch ?? g.launch;
    const started = Date.now();
    try {
      if (spec.kind === 'url') {
        const r = await openLauncherLink(spec.target);
        if (!r.ok) return r;
      } else if (BY_WINDOWS.test(spec.target)) {
        // A shortcut, an internet shortcut or a batch file is not a program: CreateProcess cannot
        // run one, and Node refuses .bat and .cmd outright. Windows itself knows what to do with
        // them, so these go to the shell. Nothing is left to watch, so the session is not timed.
        const err = await shell.openPath(spec.target);
        if (err) return { ok: false, error: `${spec.target}: ${err}` };
      } else {
        const child = spawn(spec.target, spec.args ?? [], {
          cwd: spec.cwd || path.dirname(spec.target),
          detached: true,
          stdio: 'ignore',
          windowsHide: false
        });
        // A program Windows cannot open does not make spawn throw: it arrives later as an "error"
        // event. Without waiting for one of the two, Lumen would say the game started, count a
        // session and record "last played" for a program that never ran, which is exactly how a
        // broken path hides itself. So the launch is not a launch until Windows says it is.
        await new Promise<void>((resolve, reject) => {
          child.once('spawn', () => resolve());
          child.once('error', (err) => reject(err));
        });
        // Direct launches let us time the session. Launcher-owned games (URLs) only record the launch.
        if (spec.target.toLowerCase() !== 'explorer.exe') {
          playing++;
          let counted = true;
          const done = () => { if (counted) { counted = false; playing = Math.max(0, playing - 1); } };
          child.on('close', done);
          child.on('exit', async () => {
            done();
            const ran = Date.now() - started;
            const mins = Math.round(ran / 60000);
            if (mins > 0) {
              const cur = (await store.findGame(id))?.overrides.playMinutes ?? 0;
              await store.updateOverrides(id, { playMinutes: cur + mins });
              broadcast(await store.getLibrary());
            }
            // Only the last game Lumen started brings it back, and only if it is still out of the way.
            // A program that is gone within a minute was most likely a starter that opened the real
            // game and left (many games ship one). Coming back then would put Lumen over the game
            // that is just starting, so Lumen stays down and waits to be clicked.
            if (settings.minimizeOnLaunch !== false && playing === 0 && away) {
              if (ran > QUICK_EXIT) comeBackFromGame();
              // A starter that handed over to the real game: follow the game by its folder instead.
              else comeBackWhenFolderEnds(g.installDir || path.dirname(spec.target));
            }
          });
        }
        child.on('error', () => undefined);
        child.unref();
      }
      await store.updateOverrides(id, { lastPlayed: Date.now(), playCount: (g.overrides.playCount ?? 0) + 1 });
      broadcast(await store.getLibrary());
      stepAside(settings.minimizeOnLaunch !== false);
      // Lumen started the program itself and hears when it closes; anything else is followed by
      // the folder it is installed in, so Lumen comes back after Steam, Epic and Xbox games too.
      const followed = spec.kind === 'exe' && !BY_WINDOWS.test(spec.target) && spec.target.toLowerCase() !== 'explorer.exe';
      if (settings.minimizeOnLaunch !== false && !followed) comeBackWhenFolderEnds(g.installDir);
      return { ok: true };
    } catch (e: any) {
      return { ok: false, error: whyNot(e, spec.kind === 'exe' ? spec.target : '') };
    }
  });

  ipcMain.handle('game:update', async (_e, id: string, patch: GameOverrides) => {
    const g = await store.updateOverrides(id, patch);
    broadcast(await store.getLibrary());
    return g;
  });

  ipcMain.handle('game:addManual', async (_e, input: { title: string; exe: string; args?: string; cwd?: string }) => {
    const id = `manual:${randomUUID()}`;
    const g = await store.addManual({
      id,
      source: 'manual',
      sourceGameId: id.slice(7),
      title: input.title,
      installDir: input.cwd || path.dirname(input.exe),
      launch: { kind: 'exe', target: input.exe, args: input.args ? input.args.split(' ').filter(Boolean) : [], cwd: input.cwd },
      art: {}
    });
    const settings = await store.getSettings();
    if (settings.steamGridDbKey && settings.autoFetchArt) {
      autoArt(settings.steamGridDbKey, input.title)
        .then(async (a) => {
          await store.setScannedArt(id, a);
          broadcast(await store.getLibrary());
        })
        .catch(() => undefined);
    }
    broadcast(await store.getLibrary());
    // Find out what kind of game it is right away, so it lands in its genre tab without a rescan.
    enrichPads([id]).catch(() => undefined);
    return g;
  });

  ipcMain.handle('game:remove', async (_e, id: string) => {
    await store.removeGame(id);
    broadcast(await store.getLibrary());
  });

  ipcMain.handle('categories:set', async (_e, cats: string[]) => {
    await store.setCategories(cats);
    broadcast(await store.getLibrary());
  });
  ipcMain.handle('categories:rename', async (_e, from: string, to: string) => {
    await store.renameCategory(from, to);
    broadcast(await store.getLibrary());
  });

  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:save', async (_e, patch: Partial<Settings>) => {
    const s = await store.saveSettings(patch);
    if ('launchOnStartup' in patch || 'startInBigScreen' in patch) app.setLoginItemSettings({ openAtLogin: s.launchOnStartup, args: s.launchOnStartup && s.startInBigScreen ? [BIG_ARG] : [] });
    if ('logoStyle' in patch) live()?.setIcon(markIcon(s.logoStyle));
    if ('autoUpdate' in patch) autoUpdates(s.autoUpdate !== false);
    if ('autoInstallUpdates' in patch) selfInstalling(s.autoInstallUpdates !== false);
    return s;
  });

  ipcMain.handle('dialog:pick', async (_e, kind: 'image' | 'exe' | 'audio' | 'video', multi?: boolean) => {
    const res = await dialog.showOpenDialog(live()!, {
      // Several at once for the controller backgrounds, where a console's set is a folder of files.
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters:
        kind === 'image'
          ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }]
          : kind === 'audio'
            ? [{ name: 'Music', extensions: ['mp3', 'ogg', 'wav', 'flac', 'm4a', 'opus'] }]
            : kind === 'video'
              ? [{ name: 'Video', extensions: ['mp4', 'webm', 'mkv', 'mov'] }]
              : [{ name: 'Programs', extensions: ['exe', 'bat', 'cmd', 'lnk', 'url'] }, { name: 'All files', extensions: ['*'] }]
    });
    if (res.canceled || !res.filePaths.length) return multi ? [] : undefined;
    return multi ? res.filePaths : res.filePaths[0];
  });

  ipcMain.handle('pad:backgrounds', () => bundledPadVideos());
  ipcMain.handle('update:state', () => updateState());
  ipcMain.handle('update:check', () => checkUpdate());
  ipcMain.handle('update:download', () => downloadUpdate());
  ipcMain.handle('update:install', () => { installNow(); });
  ipcMain.handle('update:hold', () => holdUpdate());

  ipcMain.handle('art:import', async (_e, file: string) => {
    await fs.mkdir(store.artDir(), { recursive: true });
    const dest = path.join(store.artDir(), `${randomUUID()}${path.extname(file).toLowerCase()}`);
    await fs.copyFile(file, dest);
    return `lumen-img://local/?p=${encodeURIComponent(dest)}`;
  });
  ipcMain.handle('art:free', async (_e, q: string) => freeArt(q, (await store.getSettings()).artSources));
  ipcMain.handle('art:fix', async () => {
    const before = (await store.getLibrary()).games.filter((g) => !hasCover(g)).length;
    if (enriching) await enriching;
    await enrichArt(await store.getLibrary(), await store.getSettings(), true);
    const after = (await store.getLibrary()).games.filter((g) => !hasCover(g)).length;
    return { missingBefore: before, missingAfter: after };
  });
  ipcMain.handle('lookup:search', (_e, q: string) => lookup(q));
  ipcMain.handle('lookup:details', (_e, id: number) => lookupDetails(id));
  ipcMain.handle('file:saveText', async (_e, name: string, content: string) => {
    const r = await dialog.showSaveDialog(live()!, { defaultPath: name, filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (r.canceled || !r.filePath) return false;
    await fs.writeFile(r.filePath, '\ufeff' + content, 'utf8');
    return true;
  });
  ipcMain.handle('art:search', async (_e, q: string) => searchArt((await store.getSettings()).steamGridDbKey, q));
  ipcMain.handle('art:list', async (_e, id: number, kind: 'cover' | 'hero' | 'logo') =>
    listArt((await store.getSettings()).steamGridDbKey, id, kind)
  );

  ipcMain.handle('power', (_e, action: PowerAction) => power(action));
  ipcMain.handle('game:info', async (_e, id: string, refresh?: boolean) => {
    const g = await store.findGame(id);
    if (!g) return null;
    try {
      return await gameInfo(g, refresh);
    } catch {
      return null;
    }
  });
  ipcMain.handle('game:trailer', async (_e, id: string) => {
    const g = await store.findGame(id);
    return g ? trailerFor(g).catch(() => null) : null;
  });
  ipcMain.handle('accounts:list', () => accountsInfo());
  ipcMain.handle('launcher:icons', () => launcherIcons());
  ipcMain.handle('accounts:signIn', async (_e, id: AccountId) => {
    try {
      const accounts = await signIn(id, live());
      // An account you sign in to is the one that launcher uses from then on: if the launcher
      // was switched off, signing in switches it back on, so its games come in on this scan.
      const st = await store.getSettings();
      if (st.enabledSources[id] === false) await store.saveSettings({ enabledSources: { ...st.enabledSources, [id]: true } });
      doScan().then(broadcast).catch(() => undefined);
      return { ok: true, accounts };
    } catch (e: any) {
      return { ok: false, accounts: await accountsInfo(), error: String(e?.message ?? e) };
    }
  });
  ipcMain.handle('accounts:signOut', (_e, id: AccountId) => signOut(id));
  ipcMain.handle('store:deals', (_e, refresh?: boolean) => deals(refresh));
  ipcMain.handle('store:pulse', (_e, kind: PulseKind, refresh?: boolean) => pulse(kind, refresh).catch(() => []));
  ipcMain.handle('shortcut:global', (_e, accel: string) => setGlobal(accel));
  ipcMain.handle('shell:openFolder', (_e, p: string) => shell.openPath(p));
  ipcMain.handle('window:fullscreen', (_e, on: boolean) => live()?.setFullScreen(on));
  ipcMain.handle('weather', async (_e, force?: boolean) => { const st = await store.getSettings(); return weather(st.weatherCity ?? '', st.weatherUnit ?? 'c', !!force); });
  ipcMain.handle('sys:drives', (_e, refresh?: boolean) => drives(!!refresh).catch(() => []));
  ipcMain.handle('pad:battery', (_e, refresh?: boolean) => padBatteries(refresh));
  ipcMain.handle('couch:status', () => couchStatus());
  ipcMain.handle('couch:setup', (_e, on: boolean) => couchSetup(!!on));
  ipcMain.handle('couch:open', (_e, what) => couchOpen(what));
  // Voice control. The renderer owns the game list and what a command means, so main does the
  // listening and passes the words straight on.
  ipcMain.handle('voice:start', async (_e, titles: string[], allowLaunch: boolean) => {
    const { voicePhrases, VOICE_WAKE } = await import('../shared/voice');
    return startVoice(voicePhrases(Array.isArray(titles) ? titles : [], allowLaunch !== false), VOICE_WAKE);
  });
  ipcMain.handle('voice:stop', async () => { await stopVoice(); return voiceState(); });
  ipcMain.handle('voice:state', () => voiceState());
  ipcMain.handle('app:quit', () => app.quit());
}

app.whenReady().then(async () => {
  // Serves local images (custom artwork, Xbox package logos) to the sandboxed renderer.
  protocol.handle('lumen-img', async (req) => {
    const p = new URL(req.url).searchParams.get('p') ?? '';
    if (!MEDIA_EXT.has(path.extname(p).toLowerCase())) return new Response('Not a media file', { status: 403 });
    // Pass Range headers through so videos and music can seek and loop.
    return net.fetch(pathToFileURL(p).toString(), { headers: req.headers });
  });
  protocol.handle('lumen-trailer', (req) => trailerRequest(req.url));
  registerIpc();
  registerLink();
  // Heard words and the listener's own state both go straight to the window.
  onVoice(
    (said) => toPage('voice:heard', said),
    (st) => toPage('voice:state', st)
  );
  await createWindow();
  setGlobal((await store.getSettings()).globalBigScreenKey);
  // The hardware monitor a 2026-11 build of Lumen set up to start with Windows: stopped and taken
  // out, once. Later, so it never holds up the window.
  setTimeout(() => { void clearSensorLeftovers(app.getPath('userData')); }, 8000);
  // Looking for a new version of Lumen. Nothing is downloaded or installed without a click.
  {
    const s = await store.getSettings();
    watchForUpdates((u) => toPage('update:changed', u), s.autoUpdate !== false, {
      selfInstall: s.autoInstallUpdates !== false,
      // A launcher's own download is as interruptible as a game: neither survives Lumen closing.
      // A game in front counts too, even one started by a stub that has already exited: a restart
      // would bring Lumen's window up over it.
      busy: () => somethingRunning() || away || lastDownloads().some((d) => d.state === 'downloading')
    });
  }
  // Tell the UI when the PC wakes so music and wallpapers can resume cleanly.
  powerMonitor.on('resume', () => toPage('app:resume'));
  // Scan on startup so the library is fresh without a click. The window asks for one too,
  // which shows the spinner; whichever gets there first, only one scan runs.
  if ((await store.getSettings()).scanOnStart !== false) doScan().then(broadcast).catch(() => undefined);
  pollDownloads().catch(() => undefined);
});

function power(action: PowerAction): { ok: boolean; error?: string } {
  if (action === 'quit') {
    app.quit();
    return { ok: true };
  }
  if (process.platform !== 'win32') return { ok: false, error: 'Power options only work on Windows' };
  switch (action) {
    case 'shutdown':
      spawn('shutdown.exe', ['/s', '/t', '0'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      break;
    case 'restart':
      spawn('shutdown.exe', ['/r', '/t', '0'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      break;
    case 'sleep': {
      // Calls Windows' own sleep function. It waits a moment first so letting go of the button or
      // mouse doesn't wake the PC straight back up. PCs with "modern standby" refuse that call, so
      // there the display is switched off instead, which is how they go to sleep.
      const script = [
        "$sig = '[DllImport(\"powrprof.dll\", SetLastError=true)] public static extern bool SetSuspendState(bool hibernate, bool force, bool wakeupEventsDisabled); [DllImport(\"user32.dll\")] public static extern bool PostMessage(IntPtr hWnd, int Msg, IntPtr wParam, IntPtr lParam);'",
        '$t = Add-Type -MemberDefinition $sig -Name LumenPower -Namespace LumenWin32 -PassThru',
        'Start-Sleep -Milliseconds 900',
        'if (-not $t::SetSuspendState($false, $false, $false)) { [void]$t::PostMessage([IntPtr]0xffff, 0x0112, [IntPtr]0xF170, [IntPtr]2) }'
      ].join('; ');
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: 'ignore', windowsHide: true });
      // No PowerShell (very rare): fall back to the classic one-liner.
      child.on('error', () => spawn('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], { detached: true, stdio: 'ignore' }).unref());
      child.unref();
      break;
    }
    case 'lock':
      spawn('rundll32.exe', ['user32.dll,LockWorkStation'], { detached: true, stdio: 'ignore' }).unref();
      break;
  }
  return { ok: true };
}

let currentGlobal = '';
function setGlobal(accel: string): boolean {
  if (currentGlobal) globalShortcut.unregister(currentGlobal);
  currentGlobal = '';
  if (!accel) return true;
  try {
    const ok = globalShortcut.register(accel, () => {
      const w = live();
      if (!w) return;
      if (w.isMinimized()) w.restore();
      w.show();
      w.focus();
      toPage('app:toggleBigScreen');
    });
    if (ok) currentGlobal = accel;
    return ok;
  } catch {
    return false;
  }
}

app.on('will-quit', () => { globalShortcut.unregisterAll(); stopWatching(); void stopVoice(); });

// The in-app browser (SteamDB, store pages): keep pop-up links inside the same tab, and never let pages
// in it run with Lumen's own privileges.
// Same version the pages are told in the user agent, so the browser hints agree with it.
const WEB_BRANDS = '"Chromium";v="150", "Google Chrome";v="150", "Not?A_Brand";v="99"';
app.whenReady().then(() => {
  session.fromPartition('persist:web').webRequest.onBeforeSendHeaders((details, cb) => {
    const h = details.requestHeaders;
    for (const k of Object.keys(h)) {
      const l = k.toLowerCase();
      if (l === 'sec-ch-ua') h[k] = WEB_BRANDS;
      else if (l === 'sec-ch-ua-full-version-list') h[k] = WEB_BRANDS.replace(/v="150"/g, 'v="150.0.0.0"');
    }
    cb({ requestHeaders: h });
  });
});
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (_ev, prefs) => {
    delete (prefs as any).preload;
    prefs.nodeIntegration = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
  });
  if (contents.getType() !== 'webview') return;
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) contents.loadURL(url);
    else shell.openExternal(url);
    return { action: 'deny' };
  });
});
app.on('window-all-closed', () => app.quit());
