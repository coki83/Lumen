import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * How much room a game takes, for launchers that don't say (GOG, EA, Ubisoft, Battle.net, Amazon,
 * Xbox, emulation, games added by hand). Steam and Epic write the size into their own files, and
 * those games are never walked.
 *
 * Walking a folder of a hundred thousand files is real disk work, so it is done one game at a time,
 * a few files at a time, and it waits while a game is running: the game gets the disk.
 */

/** Folders that are a whole drive or a system folder, never a single game, and are never walked. */
function tooBroad(dir: string): boolean {
  const d = path.resolve(dir).replace(/[\\/]+$/, '');
  if (/^[A-Za-z]:$/.test(d) || d === '' || d === '/') return true;
  const parts = d.split(/[\\/]/).filter(Boolean);
  if (parts.length < 2) return true;
  const last = parts[parts.length - 1].toLowerCase();
  return ['windows', 'program files', 'program files (x86)', 'programdata', 'users', 'steamapps', 'common', 'games', 'windowsapps', 'xboxgames'].includes(last);
}

const MAX_FILES = 1_500_000;
const BATCH = 32;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The bytes in a folder and everything under it. Links and junctions are not followed, so a folder
 * that points elsewhere is not counted twice. Undefined when the folder cannot be read at all, or
 * holds so many files it is clearly not one game.
 */
export async function measureFolder(dir: string, busy: () => boolean): Promise<number | undefined> {
  if (tooBroad(dir)) return undefined;
  try {
    if (!(await fs.stat(dir)).isDirectory()) return undefined;
  } catch {
    return undefined;
  }
  let bytes = 0;
  let files = 0;
  let readAny = false;
  const stack = [dir];
  while (stack.length) {
    while (busy()) await pause(15000);
    const cur = stack.pop()!;
    let entries: import('node:fs').Dirent[];
    try {
      entries = await fs.readdir(cur, { withFileTypes: true });
      readAny = true;
    } catch {
      continue; // a folder Windows will not open (WindowsApps, a locked save folder) is skipped
    }
    const plain: string[] = [];
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) plain.push(p);
    }
    for (let i = 0; i < plain.length; i += BATCH) {
      const sizes = await Promise.all(plain.slice(i, i + BATCH).map((p) => fs.lstat(p).then((s) => s.size, () => 0)));
      for (const s of sizes) bytes += s;
      files += sizes.length;
      if (files > MAX_FILES) return undefined;
      // Let everything else in Lumen have a turn between batches.
      await new Promise((r) => setImmediate(r));
    }
  }
  return readAny ? bytes : undefined;
}
