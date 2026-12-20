// Game details from the official Steam store API. SteamDB has no public API and doesn't allow
// scraping, so Lumen links to SteamDB instead of copying from it.
import type { Game, GameInfo } from '../shared/types';
import { normTitle } from './scanners/owned';
import { getInfoCache, setInfoCache } from './store';
import { lookupDetails } from './scraper';
import { promises as fs } from 'fs';
import path from 'path';

/** Misses cached before this time were found with the old title-only rules; look again. */
const MISS_RULES_AT = Date.parse('2026-12-20T09:30:00Z');
const GENERIC_DIR = /^(bin|bin64|binaries|win64|win32|x64|x86|game|games|retail|common|program files( \(x86\))?|steamapps|.*-win64-shipping)$/i;

/** Folders a game lives in: its install folder, and for a program you added, the folders above its exe. */
function gameFolders(g: Game): string[] {
  const out: string[] = [];
  const add = (d?: string) => { if (d && !out.includes(d)) out.push(d); };
  add(g.installDir);
  add(g.launch?.cwd);
  const exe = g.launch?.kind === 'exe' ? g.launch.target : undefined;
  if (exe && /\.(exe|bat|cmd|lnk)$/i.test(exe)) {
    let d = path.dirname(exe);
    for (let i = 0; i < 4 && d && path.dirname(d) !== d; i++, d = path.dirname(d)) add(d);
  }
  return out;
}

/** Many games ship the Steam app id they were built for in steam_appid.txt next to the exe or at the top of the folder. */
async function appIdFromFolders(dirs: string[]): Promise<number | undefined> {
  for (const d of dirs) {
    const txt = await fs.readFile(path.join(d, 'steam_appid.txt'), 'utf8').catch(() => '');
    const id = Number(txt.trim().split(/\s/)[0]);
    if (Number.isInteger(id) && id > 0) return id;
  }
  return undefined;
}

/** Artwork that came from Steam carries the app id in its address. */
function appIdFromArt(g: Game): number | undefined {
  const a = { ...g.art, ...(g.overrides.art ?? {}) };
  for (const u of [a.hero, a.cover, a.logo, a.icon, ...(a.alts ?? [])]) {
    const m = u && /steam(?:static\.com)?\/.*?apps\/(\d{2,8})\//.exec(u);
    if (m) return Number(m[1]);
  }
  return undefined;
}

/** The game's folder names, as more names to search the Steam store by ("PBZ" is a short name; its folder says "Phantom Blade Zero"). */
function folderTitles(dirs: string[]): string[] {
  const out: string[] = [];
  for (const d of dirs) {
    const b = path.basename(d).replace(/[_.]+/g, ' ').trim();
    if (b.length > 2 && !GENERIC_DIR.test(b) && !/^[a-z]:?$/i.test(b) && !out.includes(b)) out.push(b);
  }
  return out;
}

const WEEK = 7 * 24 * 3600 * 1000;
const HOURS6 = 6 * 3600 * 1000;

async function findAppId(title: string): Promise<number | undefined> {
  const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=english&cc=US`);
  if (!r.ok) return undefined;
  const j: any = await r.json();
  const want = normTitle(title);
  const items: any[] = j?.items ?? [];
  return (items.find((i) => normTitle(i.name) === want) ?? items.find((i) => normTitle(i.name).startsWith(want)))?.id;
}

export async function gameInfo(g: Game, refresh = false): Promise<GameInfo | null> {
  const cached = await getInfoCache(g.id);
  // a miss (no Steam match) is kept a week; real info refreshes every 6 hours for price and players
  const freshMiss = cached && !cached.data && cached.at >= MISS_RULES_AT;
  if (cached && !refresh && Date.now() - cached.at < (cached.data ? HOURS6 : WEEK) && (cached.data || freshMiss)) return cached.data;
  const title = g.overrides.title || g.title;
  let appId = g.source === 'steam' && /^\d+$/.test(g.sourceGameId) ? Number(g.sourceGameId) : undefined;
  const dirs = gameFolders(g);
  if (!appId) appId = await appIdFromFolders(dirs);
  if (!appId) appId = appIdFromArt(g);
  const byTitle = !appId;
  for (const name of [title, ...(g.overrides.title && g.title !== g.overrides.title ? [g.title] : []), ...folderTitles(dirs)]) {
    if (appId) break;
    appId = await findAppId(name).catch(() => undefined);
  }
  if (!appId) {
    await setInfoCache(g.id, null);
    return null;
  }
  const d = await lookupDetails(appId, refresh).catch(() => null);
  const info: GameInfo = { ...(d ?? {}), steamAppId: appId, matchedByTitle: byTitle };
  await setInfoCache(g.id, info);
  return info;
}
