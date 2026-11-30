import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ScannedGame } from '../../shared/types';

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

export async function scanRecomp(custom?: string): Promise<ScannedGame[]> {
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
  if (!dir || !lib?.installed) return [];

  const games: ScannedGame[] = [];
  for (const [key, game] of Object.entries(lib.installed)) {
    if (!game || typeof game !== 'object') continue;
    const id = game.id || key;
    const folder = game.path;
    // No folder, or a folder that is gone: the player removed it outside RecompLauncher, and a tile
    // that cannot start anything is worse than no tile.
    if (!id || !folder || !(await exists(folder))) continue;
    const exe = await programOf(folder, game.exe);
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
  return games;
}
