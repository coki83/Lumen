// Is a game still on this PC?
//
// Launchers leave things behind when a game is removed: Epic and GOG keep manifests and registry
// keys for games whose folder is long gone, uninstallers leave the "Apps & features" entry for a
// while, and Steam can take minutes to drop its appmanifest. A scan that trusts those alone kept
// uninstalled games in the library as if nothing had happened. The folder is the real answer.
import path from 'node:path';
import type { ScannedGame } from '../shared/types';
import { exists, listDir } from './util';

/**
 * Sources whose install folder Lumen can always read and whose scanner trusts a launcher's list.
 * Xbox games live in WindowsApps, which a normal program is not allowed to look into, so a closed
 * door there says nothing. Quiver and recomp scanners already insist on the game's exe being
 * there, and Lumen's own manual games point at an exe rather than a folder.
 */
const FOLDER_TELLS: ReadonlySet<string> = new Set(['steam', 'epic', 'gog', 'ea', 'ubisoft', 'battlenet', 'amazon']);

/**
 * false when the game is clearly gone (its folder is missing or empty, or Steam's manifest for it
 * is gone), true when it is clearly there, undefined when Lumen cannot tell and should leave the
 * launcher's word as it is.
 */
export async function stillInstalled(g: Pick<ScannedGame, 'source' | 'sourceGameId' | 'installDir'> & { launch?: ScannedGame['launch'] }): Promise<boolean | undefined> {
  // A game added by hand is its program: gone when that file is gone.
  if (g.source === 'manual') return g.launch?.kind === 'exe' && g.launch.target ? exists(g.launch.target) : undefined;
  if (!FOLDER_TELLS.has(g.source) || !g.installDir) return undefined;
  const dir = g.installDir.replace(/[\\/]+$/, '');
  // A drive root or a bare drive letter is not a game folder; do not judge by it.
  if (!dir || /^[a-z]:$/i.test(dir) || dir === path.parse(dir).root) return undefined;
  if (g.source === 'steam' && /^\d+$/.test(g.sourceGameId)) {
    // <library>\steamapps\common\<game>  →  <library>\steamapps\appmanifest_<id>.acf
    const manifest = path.join(path.dirname(path.dirname(dir)), `appmanifest_${g.sourceGameId}.acf`);
    if (!(await exists(manifest))) return false;
  }
  if (!(await exists(dir))) return false;
  return (await listDir(dir)).length > 0;
}

/** Drops games a scanner reported whose folder says otherwise. */
export async function keepPresent<T extends Pick<ScannedGame, 'source' | 'sourceGameId' | 'installDir'>>(games: T[]): Promise<T[]> {
  const verdicts = await Promise.all(games.map((g) => stillInstalled(g).catch(() => undefined)));
  return games.filter((_, i) => verdicts[i] !== false);
}
