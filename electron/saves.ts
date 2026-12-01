/**
 * Cloud saves. Two ways to reach the cloud, chosen in Settings:
 *
 * - Google Drive, signed in from Lumen (gdrive.ts). Lumen uploads and downloads itself: each game
 *   is a folder in "Lumen saves" holding lumen-save.json, files.zip and previous.zip.
 * - A folder that Google Drive for desktop, OneDrive or Dropbox keeps in step. Lumen copies files
 *   there and the sync app does the uploading.
 *
 * Layout inside a synced folder:
 *
 *   Lumen saves/<key>/lumen-save.json   what game, where its saves go, which PC, when
 *   Lumen saves/<key>/files/            the save folder as it was at that moment
 *   Lumen saves/<key>/previous/         the copy before that, in case the newest one was wrong
 *
 * Backing up happens on its own when a game Lumen started closes. Restoring never does, because it
 * replaces the saves on this PC; it is always the player's choice, and the saves it replaced are
 * kept in Lumen's own folder until the next restore so it can be undone.
 *
 * Nothing here runs on a timer: every call comes from a click or from a game closing.
 */
import { app } from 'electron';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CloudFolder, CloudSaveEntry, Game, SaveStatus } from '../shared/types';
import { normTitle } from './scanners/owned';
import * as drive from './gdrive';
import * as store from './store';
import { unzipTo, zipDir } from './zip';

const ROOT = 'Lumen saves';
const MANIFEST = 'lumen-save.json';
/** A save folder is small. Past this many files it is a game folder or a cache, not saves. */
const MAX_FILES = 20000;

interface Manifest {
  lumen: 1;
  title: string;
  gameId: string;
  savePath: string;
  at: number;
  pc: string;
  files: number;
  bytes: number;
}

const pcName = () => os.hostname() || 'This PC';
const home = () => os.homedir();

// ---------------------------------------------------------------------------------------------
// Paths that mean the same place on every PC

/**
 * The folders a save path is written against. Longest first, so a path under LocalLow is written
 * as %LOCALLOW% and not as %USERPROFILE%\AppData\LocalLow.
 */
function places(g?: Game): [string, string][] {
  const env = process.env;
  const user = env.USERPROFILE || home();
  const list: [string, string | undefined][] = [
    ['GAMEDIR', g?.installDir],
    ['LOCALLOW', path.join(user, 'AppData', 'LocalLow')],
    ['LOCALAPPDATA', env.LOCALAPPDATA || path.join(user, 'AppData', 'Local')],
    ['APPDATA', env.APPDATA || path.join(user, 'AppData', 'Roaming')],
    ['SAVEDGAMES', path.join(user, 'Saved Games')],
    ['DOCUMENTS', safePath('documents')],
    ['PROGRAMDATA', env.PROGRAMDATA],
    ['PUBLIC', env.PUBLIC],
    ['USERPROFILE', user]
  ];
  return list.filter((x): x is [string, string] => !!x[1]).sort((a, b) => b[1].length - a[1].length);
}

function safePath(name: 'documents'): string | undefined {
  try {
    return app.getPath(name);
  } catch {
    return undefined;
  }
}

const sameStart = (p: string, root: string) => {
  const a = path.resolve(p).toLowerCase();
  const b = path.resolve(root).toLowerCase().replace(/[\\/]+$/, '');
  return a === b || a.startsWith(b + path.sep) || a.startsWith(b + '/');
};

/** C:\Users\Coki\AppData\Roaming\Game becomes %APPDATA%\Game. */
export function withMarkers(p: string, g?: Game): string {
  for (const [name, root] of places(g)) {
    if (sameStart(p, root)) {
      const rest = path.resolve(p).slice(path.resolve(root).replace(/[\\/]+$/, '').length);
      return `%${name}%${rest}`;
    }
  }
  return p;
}

/** The other way round, with any ordinary environment variable filled in too. */
export function fillMarkers(p: string, g?: Game): string | undefined {
  const map = new Map(places(g).map(([k, v]) => [k, v]));
  let missing = false;
  const out = p.replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (all, name: string) => {
    const v = map.get(name.toUpperCase()) ?? process.env[name] ?? process.env[name.toUpperCase()];
    if (!v) missing = true;
    return v ?? all;
  });
  return missing ? undefined : path.normalize(out);
}

// ---------------------------------------------------------------------------------------------
// Small file helpers

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

/** File count, total size and newest change in a folder, stopping early on anything huge. */
async function measure(dir: string): Promise<{ files: number; bytes: number; at: number; tooBig: boolean }> {
  const r = { files: 0, bytes: 0, at: 0, tooBig: false };
  const walk = async (d: string): Promise<void> => {
    if (r.tooBig) return;
    let items: import('node:fs').Dirent[];
    try {
      items = await fs.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      const p = path.join(d, it.name);
      if (it.isDirectory()) await walk(p);
      else if (it.isFile()) {
        if (++r.files > MAX_FILES) { r.tooBig = true; return; }
        try {
          const st = await fs.stat(p);
          r.bytes += st.size;
          if (st.mtimeMs > r.at) r.at = st.mtimeMs;
        } catch {
          // A file that vanished while we looked is not worth failing over.
        }
      }
    }
  };
  await walk(dir);
  return r;
}

/** Copies a folder with its files' own dates, so a restored save is not mistaken for a new one. */
const copyDir = (from: string, to: string) => fs.cp(from, to, { recursive: true, force: true, preserveTimestamps: true });

/** Removes everything inside a folder but keeps the folder, in case the game holds it open. */
async function emptyDir(dir: string) {
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) await fs.rm(path.join(dir, name), { recursive: true, force: true });
}

// ---------------------------------------------------------------------------------------------
// Which cloud folders this PC has

async function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

/** Google Drive for desktop: its own drive letter (G: unless changed), or a folder in your home. */
async function googleDrive(): Promise<string[]> {
  const found: string[] = [];
  const homes = ['My Drive', 'Google Drive'].map((n) => path.join(home(), n));
  for (const h of homes) if (await isDir(h)) found.push(h);
  if (process.platform !== 'win32') return found;
  // A drive letter that is a disconnected network share can take ages to answer, so each one
  // gets a moment and no more.
  const letters = 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const hits = await Promise.all(
    letters.map((l) =>
      within(
        (async () => {
          const root = `${l}:\\`;
          if (await isDir(path.join(root, 'My Drive'))) return path.join(root, 'My Drive');
          // Drive names "My Drive" in the account's own language. The hidden shortcut folder is
          // the same in every language, so it says this is Drive, and the one ordinary folder
          // next to it that is not the shared drives is yours.
          if (!(await isDir(path.join(root, '.shortcut-targets-by-id')))) return undefined;
          const names = (await fs.readdir(root, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('$'));
          return names.length ? path.join(root, names[0].name) : undefined;
        })(),
        1500,
        undefined
      )
    )
  );
  for (const h of hits) if (h) found.push(h);
  return found;
}

async function dropbox(): Promise<{ label: string; path: string }[]> {
  const out: { label: string; path: string }[] = [];
  for (const base of [process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean) as string[]) {
    const info = await readJson<Record<string, { path?: string }>>(path.join(base, 'Dropbox', 'info.json'));
    if (!info) continue;
    if (info.personal?.path) out.push({ label: 'Dropbox', path: info.personal.path });
    if (info.business?.path) out.push({ label: 'Dropbox (work)', path: info.business.path });
    break;
  }
  if (!out.length && (await isDir(path.join(home(), 'Dropbox')))) out.push({ label: 'Dropbox', path: path.join(home(), 'Dropbox') });
  return out;
}

export async function cloudFolders(): Promise<CloudFolder[]> {
  const out: CloudFolder[] = [];
  const seen = new Set<string>();
  const add = (f: CloudFolder) => {
    const k = path.resolve(f.path).toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(f);
  };
  for (const p of await googleDrive()) add({ kind: 'gdrive', label: 'Google Drive', path: p });
  const env = process.env;
  const personal = env.OneDriveConsumer || (env.OneDrive && env.OneDrive !== env.OneDriveCommercial ? env.OneDrive : undefined);
  for (const [p, label] of [[personal, 'OneDrive'], [env.OneDriveCommercial, 'OneDrive (work)']] as const) {
    if (p && (await isDir(p))) add({ kind: 'onedrive', label, path: p });
  }
  for (const d of await dropbox()) if (await isDir(d.path)) add({ kind: 'dropbox', label: d.label, path: d.path });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Guessing where a game keeps its saves

const squash = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');

/** The names a game's save folder is likely to have: its title, its program, its folder. */
function namesFor(g: Game): string[] {
  const names = new Set<string>();
  const add = (s?: string) => {
    const q = s && squash(s);
    if (q && q.length >= 3) names.add(q);
  };
  add(g.overrides.title);
  add(g.title);
  // "The Witcher 3: Wild Hunt" saves as "The Witcher 3"; the part before a colon is worth a try.
  for (const t of [g.overrides.title, g.title]) if (t && /[:\-–]/.test(t)) add(t.split(/[:\-–]/)[0]);
  const exe = (g.overrides.launch ?? g.launch)?.target;
  if (exe && /\.exe$/i.test(exe)) add(path.basename(exe, path.extname(exe)).replace(/(-win64-shipping|-win64|_x64|x64|-shipping)$/i, ''));
  if (g.installDir) add(path.basename(g.installDir));
  return [...names];
}

const matches = (dirName: string, names: string[]) => {
  const d = squash(dirName);
  if (d.length < 3) return false;
  return names.some((n) => d === n || (n.length >= 6 && d.length >= 6 && (d.startsWith(n) || n.startsWith(d))));
};

const SAVE_WORDS = ['save', 'saves', 'savegame', 'savegames', 'savedata', 'saved', 'userdata', 'profiles'];

export async function guessSaves(id: string): Promise<string[]> {
  const g = await store.findGame(id);
  if (!g) return [];
  const names = namesFor(g);
  const found: string[] = [];
  const user = process.env.USERPROFILE || home();
  const docs = safePath('documents');
  const roots: { dir?: string; depth: number }[] = [
    { dir: docs && path.join(docs, 'My Games'), depth: 1 },
    { dir: path.join(user, 'Saved Games'), depth: 1 },
    { dir: docs, depth: 1 },
    { dir: process.env.APPDATA, depth: 2 },
    { dir: process.env.LOCALAPPDATA, depth: 2 },
    { dir: path.join(user, 'AppData', 'LocalLow'), depth: 2 }
  ];
  const look = async (dir: string, depth: number) => {
    const items = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const it of items) {
      if (!it.isDirectory()) continue;
      const p = path.join(dir, it.name);
      if (matches(it.name, names)) found.push(await narrow(p));
      else if (depth > 1) await look(p, depth - 1);
    }
  };
  for (const r of roots) if (r.dir) await look(r.dir, r.depth);
  // Games that keep their saves next to themselves.
  if (g.installDir) {
    const items = await fs.readdir(g.installDir, { withFileTypes: true }).catch(() => []);
    for (const it of items) if (it.isDirectory() && SAVE_WORDS.includes(it.name.toLowerCase())) found.push(path.join(g.installDir, it.name));
  }
  // The most recently touched first, since that is the one the game is writing to.
  const dated = await Promise.all(
    [...new Set(found)].map(async (p) => {
      const m = await measure(p);
      return { p, m };
    })
  );
  return dated
    .filter((x) => !x.m.tooBig && x.m.files > 0)
    .sort((a, b) => b.m.at - a.m.at)
    .slice(0, 6)
    .map((x) => withMarkers(x.p, g));
}

/** Unreal games keep logs and settings next to their saves; only the saves are worth carrying. */
async function narrow(p: string): Promise<string> {
  for (const sub of [path.join('Saved', 'SaveGames'), 'SaveGames', 'Saves', 'saves']) {
    if (await isDir(path.join(p, sub))) return path.join(p, sub);
  }
  return p;
}

// ---------------------------------------------------------------------------------------------
// This PC's own record of what it last took from or gave to the cloud

const stateFile = () => path.join(app.getPath('userData'), 'cloud-saves.json');
type SyncState = Record<string, { synced?: number; undoAt?: number }>;
async function readState(): Promise<SyncState> {
  return (await readJson<SyncState>(stateFile())) ?? {};
}
async function writeState(id: string, patch: { synced?: number; undoAt?: number }) {
  const s = await readState();
  s[id] = { ...s[id], ...patch };
  await fs.mkdir(path.dirname(stateFile()), { recursive: true });
  await fs.writeFile(stateFile(), JSON.stringify(s, null, 2));
}
const undoDir = (id: string) => path.join(app.getPath('userData'), 'save-undo', id.replace(/[^\w.-]+/g, '_'));

// ---------------------------------------------------------------------------------------------
// Back up, restore, undo

/** The folder name a game's saves live under in the cloud. Not the shown name, which can change. */
export function keyFor(g: Game): string {
  if (g.overrides.saveKey) return g.overrides.saveKey;
  const k = g.title.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return k || g.id.replace(/[^\w]+/g, '-');
}

// ---------------------------------------------------------------------------------------------
// The two places a copy can live: a synced folder, or Lumen's own Google Drive sign-in.

interface Target {
  /** For the line that says where the copy is. */
  where: string;
  read(key: string): Promise<Manifest | undefined>;
  list(): Promise<{ key: string; man: Manifest }[]>;
  /** Replaces the cloud copy with the folder's files, keeping the one before as "previous". */
  push(key: string, local: string, man: Manifest): Promise<void>;
  /** Writes the cloud copy's files into an empty folder. */
  pull(key: string, into: string): Promise<void>;
}

function folderTarget(base: string): Target {
  const root = path.join(base, ROOT);
  return {
    where: base,
    async read(key) {
      const man = await readJson<Manifest>(path.join(root, key, MANIFEST));
      return man && (await isDir(path.join(root, key, 'files'))) ? man : undefined;
    },
    async list() {
      const out: { key: string; man: Manifest }[] = [];
      for (const d of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
        if (!d.isDirectory()) continue;
        const man = await this.read(d.name);
        if (man) out.push({ key: d.name, man });
      }
      return out;
    },
    async push(key, local, man) {
      const dir = path.join(root, key);
      const incoming = path.join(dir, 'files.incoming');
      try {
        await fs.mkdir(dir, { recursive: true });
        await fs.rm(incoming, { recursive: true, force: true });
        await copyDir(local, incoming);
        // The new copy is complete before the old one is moved, so a failure halfway leaves the
        // cloud holding the last good copy, never half of one.
        if (await isDir(path.join(dir, 'files'))) {
          await fs.rm(path.join(dir, 'previous'), { recursive: true, force: true });
          await fs.rename(path.join(dir, 'files'), path.join(dir, 'previous'));
        }
        await fs.rename(incoming, path.join(dir, 'files'));
        await fs.writeFile(path.join(dir, MANIFEST), JSON.stringify(man, null, 2));
      } finally {
        await fs.rm(incoming, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    async pull(key, into) {
      await copyDir(path.join(root, key, 'files'), into);
    }
  };
}

/** On Google Drive each game is a folder holding its manifest and one zip of the saves. */
const driveTarget: Target = {
  where: 'Google Drive',
  async read(key) {
    const root = await drive.savesRoot(false);
    if (!root) return undefined;
    const dir = await drive.folder(root, key, false);
    if (!dir) return undefined;
    const files = await drive.children(dir);
    const man = files.find((f) => f.name === MANIFEST);
    if (!man || !files.some((f) => f.name === 'files.zip')) return undefined;
    try {
      return JSON.parse((await drive.download(man.id)).toString('utf8')) as Manifest;
    } catch {
      return undefined;
    }
  },
  async list() {
    const root = await drive.savesRoot(false);
    if (!root) return [];
    const dirs = (await drive.children(root)).filter((f) => f.mimeType === 'application/vnd.google-apps.folder');
    const out: { key: string; man: Manifest }[] = [];
    await Promise.all(
      dirs.map(async (d) => {
        const man = await this.read(d.name).catch(() => undefined);
        if (man) out.push({ key: d.name, man });
      })
    );
    return out;
  },
  async push(key, local, man) {
    const zip = await zipDir(local);
    const root = (await drive.savesRoot(true))!;
    const dir = (await drive.folder(root, key, true))!;
    const files = await drive.children(dir);
    const cur = files.find((f) => f.name === 'files.zip');
    const prev = files.find((f) => f.name === 'previous.zip');
    // Upload first, under a name nothing reads, then swap names: a cut-off upload never replaces
    // a good copy.
    const fresh = await drive.upload(dir, 'files.incoming.zip', 'application/zip', zip);
    if (cur) {
      if (prev) await drive.remove(prev.id);
      await drive.rename(cur.id, 'previous.zip');
    }
    await drive.rename(fresh, 'files.zip');
    const m = files.find((f) => f.name === MANIFEST);
    await drive.upload(dir, MANIFEST, 'application/json', Buffer.from(JSON.stringify(man, null, 2)), m?.id);
    for (const f of files) if (f.name === 'files.incoming.zip') await drive.remove(f.id);
  },
  async pull(key, into) {
    const root = await drive.savesRoot(false);
    const dir = root && (await drive.folder(root, key, false));
    const zip = dir && (await drive.findOne(dir, 'files.zip', false));
    if (!zip) throw new Error('The copy in Google Drive has gone.');
    await unzipTo(await drive.download(zip.id), into);
  }
};

async function target(): Promise<Target | undefined> {
  const s = await store.getSettings();
  if (s.cloudSaveTarget === 'gdrive') return driveTarget;
  if (s.cloudSaveTarget === 'folder' && s.cloudSaveFolder) return folderTarget(s.cloudSaveFolder);
  return undefined;
}

const NO_TARGET = 'Turn on cloud saves in Settings, Cloud saves first.';

export async function saveStatus(id: string): Promise<SaveStatus> {
  const pc = pcName();
  const g = await store.findGame(id);
  if (!g) return { localExists: false, newerInCloud: false, pc };
  const st: SaveStatus = { localExists: false, newerInCloud: false, pc };
  const local = g.overrides.savePath ? fillMarkers(g.overrides.savePath, g) : undefined;
  if (local) {
    st.local = local;
    if (await isDir(local)) {
      st.localExists = true;
      const m = await measure(local);
      st.localAt = m.at || undefined;
      st.localFiles = m.files;
      st.localBytes = m.bytes;
    }
  }
  const t = await target();
  const state = (await readState())[id];
  if (t) {
    st.where = t.where;
    try {
      const man = await t.read(keyFor(g));
      if (man) {
        st.cloud = { at: man.at, pc: man.pc, files: man.files, bytes: man.bytes, savePath: man.savePath };
        st.newerInCloud = man.pc !== pc && man.at > (state?.synced ?? 0) && man.at > (st.localAt ?? 0);
      }
    } catch (e) {
      st.cloudError = plain(e);
    }
  }
  if (state?.undoAt && (await isDir(path.join(undoDir(id), 'files')))) st.undoAt = state.undoAt;
  return st;
}

type Result = { ok: boolean; error?: string; status?: SaveStatus };

/** One game at a time: a second backup of the same game waits for the first. */
const busy = new Map<string, Promise<unknown>>();
function oneAtATime<T>(id: string, job: () => Promise<T>): Promise<T> {
  const prev = busy.get(id) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(job);
  busy.set(id, next);
  next.finally(() => busy.get(id) === next && busy.delete(id)).catch(() => undefined);
  return next;
}

/** Copies this PC's saves to the cloud. */
export function backupSaves(id: string): Promise<Result> {
  return oneAtATime(id, async () => {
    const g = await store.findGame(id);
    if (!g) return { ok: false, error: 'Game not found' };
    const t = await target();
    if (!t) return { ok: false, error: NO_TARGET };
    if (!g.overrides.savePath) return { ok: false, error: 'Lumen does not know where this game keeps its saves yet.' };
    const local = fillMarkers(g.overrides.savePath, g);
    if (!local || !(await isDir(local))) return { ok: false, error: `There are no saves at ${local ?? g.overrides.savePath} yet.` };
    const m = await measure(local);
    if (m.tooBig) return { ok: false, error: 'That folder holds far too many files to be a save folder. Pick the folder the saves are in.' };
    // An empty folder would replace good saves in the cloud with nothing.
    if (!m.files) return { ok: false, error: 'The save folder is empty, so there is nothing to back up.' };
    try {
      const man: Manifest = { lumen: 1, title: g.overrides.title || g.title, gameId: g.id, savePath: g.overrides.savePath, at: Date.now(), pc: pcName(), files: m.files, bytes: m.bytes };
      await t.push(keyFor(g), local, man);
      await writeState(id, { synced: man.at });
      return { ok: true, status: await saveStatus(id) };
    } catch (e: any) {
      return { ok: false, error: plain(e) };
    }
  });
}

/** Puts the cloud copy in place of this PC's saves. What was here is kept aside first. */
export function restoreSaves(id: string): Promise<Result> {
  return oneAtATime(id, async () => {
    const g = await store.findGame(id);
    if (!g) return { ok: false, error: 'Game not found' };
    const t = await target();
    if (!t) return { ok: false, error: NO_TARGET };
    const key = keyFor(g);
    let man: Manifest | undefined;
    try {
      man = await t.read(key);
    } catch (e) {
      return { ok: false, error: plain(e) };
    }
    if (!man) return { ok: false, error: t === driveTarget ? 'There is no copy of this game\'s saves in Google Drive yet.' : 'There is no copy of this game\'s saves in the cloud folder yet. If the other PC made one, give the sync app a moment to bring it down.' };
    // A game added on this PC that has no save folder yet takes the one the other PC used.
    let savePath = g.overrides.savePath;
    if (!savePath) {
      savePath = man.savePath;
      await store.updateOverrides(id, { savePath });
    }
    const local = fillMarkers(savePath, g);
    if (!local) return { ok: false, error: `This PC has no folder for ${savePath}.` };
    // Fetched into a folder of Lumen's own first, so a failed download leaves the saves alone.
    const fetched = path.join(app.getPath('userData'), 'save-incoming', id.replace(/[^\w.-]+/g, '_'));
    try {
      await fs.rm(fetched, { recursive: true, force: true });
      await fs.mkdir(fetched, { recursive: true });
      await t.pull(key, fetched);
      // A sync app can bring the manifest down before the files, and Google Drive for desktop
      // streams files as placeholders that may come through empty when it cannot fetch them.
      // The copy must match what the manifest says was written, or this PC's saves are left alone.
      const got = await measure(fetched);
      if (got.files < man.files || got.bytes < man.bytes) {
        return {
          ok: false,
          error: t === driveTarget
            ? 'The copy in Google Drive came down incomplete. Nothing was changed; try again in a moment.'
            : `The copy in the cloud folder is not all on this PC yet (${got.files} of ${man.files} files, ${Math.round(got.bytes / 1024)} of ${Math.round(man.bytes / 1024)} KB). Nothing was changed. Let the sync app finish, or mark the Lumen saves folder Available offline, then try again.`
        };
      }
      const undo = undoDir(id);
      await fs.rm(undo, { recursive: true, force: true });
      if (await isDir(local)) {
        await copyDir(local, path.join(undo, 'files'));
        await fs.writeFile(path.join(undo, 'from.json'), JSON.stringify({ local, at: Date.now() }));
        await writeState(id, { undoAt: Date.now() });
      }
      await fs.mkdir(local, { recursive: true });
      await emptyDir(local);
      await copyDir(fetched, local);
      await writeState(id, { synced: man.at });
      return { ok: true, status: await saveStatus(id) };
    } catch (e: any) {
      return { ok: false, error: plain(e) };
    } finally {
      await fs.rm(fetched, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}

/** Puts back the saves the last restore replaced. */
export async function undoRestore(id: string): Promise<Result> {
  const g = await store.findGame(id);
  if (!g) return { ok: false, error: 'Game not found' };
  const undo = undoDir(id);
  const from = await readJson<{ local: string }>(path.join(undo, 'from.json'));
  if (!from || !(await isDir(path.join(undo, 'files')))) return { ok: false, error: 'There is nothing to put back.' };
  try {
    await fs.mkdir(from.local, { recursive: true });
    await emptyDir(from.local);
    await copyDir(path.join(undo, 'files'), from.local);
    await fs.rm(undo, { recursive: true, force: true });
    // The cloud copy is newer than these saves again, so it is offered again.
    await writeState(id, { undoAt: 0, synced: 0 });
    return { ok: true, status: await saveStatus(id) };
  } catch (e: any) {
    return { ok: false, error: plain(e) };
  }
}

/** Every game that has saves in the cloud, matched to this library where it can be. */
export async function cloudSaves(games: Game[]): Promise<CloudSaveEntry[]> {
  const t = await target();
  if (!t) return [];
  const out: CloudSaveEntry[] = [];
  for (const { key, man } of await t.list()) {
    const mine =
      games.find((g) => keyFor(g) === key) ??
      games.find((g) => g.id === man.gameId) ??
      games.find((g) => normTitle(g.overrides.title || g.title) === normTitle(man.title));
    out.push({ key, title: man.title, at: man.at, pc: man.pc, savePath: man.savePath, gameId: mine?.id });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Windows' error codes are not words; the common ones are said plainly. */
function plain(e: any): string {
  const code = e?.code;
  if (code === 'EBUSY' || code === 'EPERM') return 'A file is in use. Close the game and try again.';
  if (code === 'ENOSPC') return 'The drive is full.';
  if (code === 'EACCES') return 'Windows would not let Lumen write there.';
  return String(e?.message ?? e);
}
