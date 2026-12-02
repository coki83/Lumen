import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ScannedGame } from '../../shared/types';
import { drives } from '../disk';

/**
 * RecompLauncher (github.com/elripalda/RecompLauncher) installs PC recompilations: console games
 * rebuilt as native PC programs, fetched from their authors' own GitHub releases. Like Quiver it is
 * a Tauri app, so its state sits in %APPDATA%\com.recomplauncher.app, and everything it has
 * installed is in one file there, library.json, written by its Rust side as plain JSON.
 *
 * Lumen only reads that file. It never writes it, never starts RecompLauncher to ask it anything,
 * and ships none of its code: RecompLauncher is GPL-3.0, so copying from it would pull Lumen's MIT
 * licence with it. Reading the files a program leaves on your own PC is not copying it.
 */
const DATA_DIRS = (custom?: string) => {
  const roaming = process.env.APPDATA ?? '';
  const local = process.env.LOCALAPPDATA ?? '';
  const home = process.env.USERPROFILE ?? '';
  const names = ['com.recomplauncher.app', 'RecompLauncher', 'recomplauncher'];
  const roots = [roaming, local, home ? path.join(home, '.local', 'share') : ''].filter(Boolean);
  return [
    ...(custom ? [custom.trim()] : []),
    ...roots.flatMap((root) => names.map((n) => path.join(root, n)))
  ].filter(Boolean);
};

/** One installed recomp, as RecompLauncher's `Installed` struct writes itself out. */
interface Installed {
  id?: string;
  name?: string;
  repo?: string;
  version?: string;
  /** The game's own folder, absolute. */
  path?: string;
  /** The program to start, relative to `path` unless it is already absolute. */
  exe?: string;
  /** Artwork files, in the launcher's covers folder. */
  cover_file?: string;
  hero_file?: string;
  logo_file?: string;
  icon_file?: string;
  played_secs?: number;
  last_played?: number;
  /** An installer-style recomp that has not been set up yet has nothing to start. */
  installer?: boolean;
  setup_done?: boolean;
}

/**
 * RecompLauncher's own field names are not something Lumen can be sure of from the outside, and a
 * wrong guess is invisible: the folder or the program simply reads as missing and the tile either
 * disappears or starts the wrong file. So each value is looked for under every name that launcher
 * family uses, case and underscores ignored.
 */
function pick(game: Record<string, unknown>, names: string[]): string | undefined {
  const flat = (k: string) => k.toLowerCase().replace(/[_-]/g, '');
  const want = new Set(names.map(flat));
  for (const [key, value] of Object.entries(game)) {
    if (want.has(flat(key)) && typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

const FOLDER_KEYS = ['path', 'dir', 'folder', 'installPath', 'installDir', 'installedPath', 'location', 'gamePath'];
const EXE_KEYS = ['exe', 'executable', 'program', 'launchExe', 'binary', 'entry', 'startProgram', 'mainExecutable'];

interface Library {
  installed?: Record<string, Installed>;
  settings?: { library_dir?: string };
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

const exists = (p: string) => fs.access(p).then(() => true, () => false);

/**
 * The folder holding library.json. A half-written library is renamed to library.broken.json by
 * RecompLauncher itself, and it keeps the last good copy as library.recovered.json, so when the
 * live file will not parse those are worth trying before giving up on the whole launcher.
 */
const FILES = ['library.json', 'library.recovered.json'];

async function libraryIn(dir: string): Promise<Library | undefined> {
  for (const name of FILES) {
    const doc = await readJson<Library>(path.join(dir, name));
    if (doc && typeof doc === 'object' && doc.installed && typeof doc.installed === 'object') return doc;
  }
  return undefined;
}

const SKIP = /^(unins|setup|vcredist|dxsetup|dotnet|crashhandler|uninstall|notification_helper)/i;

/**
 * What to start. RecompLauncher records the program itself, which is the honest answer and the one
 * its own Play button uses. Only when that is missing does Lumen guess, the same way it does for
 * Quiver: the biggest .exe in the folder, or one folder down, ignoring installers and helpers.
 */
async function programOf(dir: string, named?: string): Promise<string | undefined> {
  if (named) {
    const full = path.isAbsolute(named) ? named : path.join(dir, named);
    if (await exists(full)) return full;
  }
  const best: { file: string; size: number }[] = [];
  const look = async (at: string, depth: number) => {
    let entries: import('node:fs').Dirent[] = [];
    try {
      entries = await fs.readdir(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(at, e.name);
      if (e.isFile() && e.name.toLowerCase().endsWith('.exe') && !SKIP.test(e.name)) {
        const size = await fs.stat(full).then((s) => s.size, () => 0);
        best.push({ file: full, size });
      } else if (e.isDirectory() && depth > 0 && !/^(mods|saves|data|docs|looks|assets)$/i.test(e.name)) {
        await look(full, depth - 1);
      }
    }
  };
  await look(dir, 1);
  best.sort((a, b) => b.size - a.size);
  return best[0]?.file;
}

const local = (p: string) => `lumen-img://local/?p=${encodeURIComponent(p)}`;

/**
 * The artwork RecompLauncher already downloaded, so a recomp arrives in Lumen with its own cover
 * rather than a grey tile. The fields hold file names in the launcher's covers folder; a path that
 * is already absolute is taken as it is.
 */
async function artOf(game: Installed, dir: string): Promise<ScannedGame['art']> {
  const covers = path.join(dir, 'covers');
  const find = async (name?: string): Promise<string | undefined> => {
    if (!name) return undefined;
    for (const full of path.isAbsolute(name) ? [name] : [path.join(covers, name), path.join(dir, name)]) {
      if (await exists(full)) return local(full);
    }
    return undefined;
  };
  const [cover, hero, logo, icon] = await Promise.all([
    find(game.cover_file),
    find(game.hero_file),
    find(game.logo_file),
    find(game.icon_file)
  ]);
  const art: ScannedGame['art'] = {};
  if (cover) art.cover = cover;
  if (hero) art.hero = hero;
  if (logo) art.logo = logo;
  if (icon) art.icon = icon;
  return art;
}

export async function scanRecomp(custom?: string, sweep = true): Promise<ScannedGame[]> {
  let dir: string | undefined;
  let lib: Library | undefined;
  for (const candidate of DATA_DIRS(custom)) {
    const found = await libraryIn(candidate);
    if (found) {
      dir = candidate;
      lib = found;
      break;
    }
  }
  // No RecompLauncher on this PC, or nothing installed through it: the drives may still hold
  // recomps unpacked by hand, which is the whole point of the sweep.
  if (!dir || !lib?.installed) return sweep ? sweepRecomps() : [];

  const games: ScannedGame[] = [];
  for (const [key, game] of Object.entries(lib.installed)) {
    if (!game || typeof game !== 'object') continue;
    const id = game.id || key;
    const folder = pick(game as Record<string, unknown>, FOLDER_KEYS);
    // No folder, or a folder that is gone: the player removed it outside RecompLauncher, and a tile
    // that cannot start anything is worse than no tile.
    if (!id || !folder || !(await exists(folder))) continue;
    const exe = await programOf(folder, pick(game as Record<string, unknown>, EXE_KEYS));
    // An installer-style recomp that has not been through its setup has nothing to run yet.
    if (!exe) continue;
    games.push({
      id: `recomp:${id}`,
      source: 'recomp',
      sourceGameId: id,
      title: game.name || id,
      installDir: folder,
      launch: { kind: 'exe', target: exe, cwd: folder },
      art: await artOf(game, dir)
    });
  }
  return sweep ? [...games, ...(await sweepRecomps(undefined, games.map((g) => g.installDir!)))] : games;
}

// ---------------------------------------------------------------------------
// Recomps that RecompLauncher did not install
//
// Coki keeps recomps on several drives, unpacked by hand from the authors' own release zips, so
// nothing in library.json knows about them. Those folders can still be recognised: a recomp ships
// a manifest called recomplauncher.json at the top of its release, next to the program, and the
// ones that do not are still called something with "recomp" in the program's name. Both are cheap
// to spot, and neither needs RecompLauncher to be installed at all.
//
// A sweep of whole hard drives is the expensive part, not the recognising, so it is fenced in:
// a depth limit, a folder budget, a time budget, and a list of places a game is never unpacked
// into. It runs only during a scan, which is something the player asked for.

/** The manifest a recomp ships at the top of its release, beside the program. */
interface Manifest {
  name?: string;
  repo?: string;
  start?: { program?: string[] | string };
}

/** Folders no recomp is ever unpacked into, and that would cost the sweep dearly. */
const NEVER = new Set([
  'windows', 'winnt', '$recycle.bin', 'system volume information', 'recovery', 'perflogs',
  'program files', 'program files (x86)', 'programdata', 'msocache', 'config.msi',
  'appdata', 'node_modules', '.git', '.svn', 'onedrive', 'dropbox', 'google drive',
  '$windows.~bt', '$windows.~ws', 'intel', 'amd', 'nvidia', 'drivers', 'temp', 'tmp', 'cache'
]);

/** Folders inside a game that cannot themselves hold another game. */
const INSIDE = /^(mods|saves|data|docs|looks|assets|bin|lib|locale|fonts|shaders|plugins|logs)$/i;

const SWEEP_DEPTH = 5;
const SWEEP_FOLDERS = 60000;
const SWEEP_MS = 20000;

/** A tidier name for a folder like "zelda-64-recomp" or "Starlight64_Recompiled". */
function nameFromFolder(folder: string): string {
  const words = path.basename(folder).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return words.replace(/\b[a-z]/g, (c) => c.toUpperCase()) || path.basename(folder);
}

/**
 * The program a manifest names: `start.program` is a list of paths inside the release, tried in
 * order, and the first one that is actually there is the one the launcher would run.
 */
async function programFromManifest(dir: string, m: Manifest): Promise<string | undefined> {
  const listed = m.start?.program;
  const list = Array.isArray(listed) ? listed : listed ? [listed] : [];
  for (const rel of list) {
    if (typeof rel !== 'string' || !rel.trim()) continue;
    const full = path.isAbsolute(rel) ? rel : path.join(dir, rel);
    if (await exists(full)) return full;
  }
  return undefined;
}

/** A program whose own name says it is a recompilation, for a folder that ships no manifest. */
const RECOMP_EXE = /recomp|recompiled|decomp(iled)?|port(ed)?64/i;

/**
 * Does this folder hold a recomp? The manifest is the sure answer; failing that, a program named
 * like one. Returns what to start and what to call it, or nothing.
 */
async function recompIn(dir: string): Promise<{ exe: string; title: string; repo?: string } | undefined> {
  const manifest = await readJson<Manifest>(path.join(dir, 'recomplauncher.json'));
  if (manifest && typeof manifest === 'object') {
    const exe = (await programFromManifest(dir, manifest)) ?? (await programOf(dir));
    if (exe) return { exe, title: manifest.name?.trim() || nameFromFolder(dir), repo: manifest.repo };
  }
  let entries: import('node:fs').Dirent[] = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const named = entries.find((e) => e.isFile() && e.name.toLowerCase().endsWith('.exe') && RECOMP_EXE.test(e.name) && !SKIP.test(e.name));
  if (!named) return undefined;
  return { exe: path.join(dir, named.name), title: nameFromFolder(dir) };
}

/**
 * Walks a drive looking for recomp folders. Breadth first, so the shallow places people actually
 * keep games are reached before any deep corner, and the budgets below cut it off rather than
 * letting one crowded disk hold up a scan. A folder that turns out to be a recomp is not walked
 * into: whatever is inside it belongs to that game.
 */
async function sweepRoot(root: string, found: Map<string, ScannedGame>, skip: Set<string>, until: number, budget: { left: number }): Promise<void> {
  let level = [root];
  for (let depth = 0; depth <= SWEEP_DEPTH && level.length; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      if (budget.left <= 0 || Date.now() > until) return;
      budget.left--;
      const key = dir.toLowerCase();
      // A folder RecompLauncher already accounts for is neither listed again nor walked into.
      if (skip.has(key) || found.has(key)) continue;
      {
        const hit = await recompIn(dir);
        if (hit) {
          found.set(key, {
            id: `recomp:loose:${key}`,
            source: 'recomp',
            sourceGameId: `loose:${key}`,
            title: hit.title,
            installDir: dir,
            launch: { kind: 'exe', target: hit.exe, cwd: dir },
            art: {}
          });
          continue; // its own subfolders are its files, not more games
        }
      }
      if (depth === SWEEP_DEPTH) continue;
      let entries: import('node:fs').Dirent[] = [];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue; // a drive that is asleep, a folder Windows will not open: not worth a failed scan
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.isSymbolicLink()) continue;
        const name = e.name.toLowerCase();
        if (name.startsWith('.') || NEVER.has(name) || INSIDE.test(e.name)) continue;
        next.push(path.join(dir, e.name));
      }
    }
    level = next;
  }
}

/**
 * Every recomp on the PC that RecompLauncher did not install: the ones unpacked by hand onto any
 * drive. `roots` is for testing; left out, it is every fixed and removable drive Windows reports.
 */
export async function sweepRecomps(roots?: string[], already: string[] = []): Promise<ScannedGame[]> {
  const found = new Map<string, ScannedGame>();
  const skip = new Set(already.map((d) => path.resolve(d).toLowerCase()));
  const where = roots ?? (process.platform === 'win32' ? (await drives()).map((d) => `${d.letter}\\`) : []);
  const until = Date.now() + SWEEP_MS;
  const budget = { left: SWEEP_FOLDERS };
  for (const root of where) {
    if (Date.now() > until || budget.left <= 0) break;
    await sweepRoot(root, found, skip, until, budget);
  }
  return [...found.values()];
}
