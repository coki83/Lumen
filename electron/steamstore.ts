// Steam's public store service. It knows every app's real name, type and current artwork paths
// (newer games use hashed image URLs that the old fixed paths miss).
import type { Artwork, PadSupport, PlayModes } from '../shared/types';
import { normTitle } from './scanners/owned';
import { genresFromSteamGenres, genresFromTagIds, genresFromTags } from '../shared/genres';
import { getInfoCache, setInfoCache } from './store';

const ASSET_BASE = 'https://shared.akamai.steamstatic.com/store_item_assets/';
export interface StoreItem { appid: number; name?: string; type?: number; art: Artwork; controller?: PadSupport; modes?: PlayModes; genres?: string[] }

export async function steamItems(ids: number[]): Promise<Map<number, StoreItem>> {
  const out = new Map<number, StoreItem>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const input = { ids: chunk.map((appid) => ({ appid })), context: { language: 'english', country_code: 'US' }, data_request: { include_assets: true, include_basic_info: true, include_platforms: true, include_tag_count: 20 } };
    try {
      const r = await fetch(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`);
      if (!r.ok) continue;
      const j: any = await r.json();
      for (const it of j?.response?.store_items ?? []) {
        if (!it.appid) continue;
        const a = it.assets ?? {};
        const fmt: string | undefined = a.asset_url_format;
        const url = (f?: string) => (fmt && f ? ASSET_BASE + fmt.replace('${FILENAME}', f) : undefined);
        out.set(it.appid, {
          appid: it.appid,
          name: it.name,
          type: it.type,
          controller: padOf(it),
          modes: modesOf(it),
          genres: genresOf(it),
          art: {
            cover: url(a.library_capsule_2x ?? a.library_capsule),
            hero: url(a.library_hero_2x ?? a.library_hero),
            logo: url(a.library_logo ?? a.library_logo_2x),
            icon: url(a.header ?? a.main_capsule)
          }
        });
      }
    } catch {
      /* network hiccup: try the rest */
    }
  }
  return out;
}

/**
 * Steam store category ids for how a game is played: 2 single-player, 1 multi-player, 9 co-op,
 * 36 online PvP, 37 shared-screen PvP, 38 online co-op, 39 shared-screen co-op. The two screen
 * ones count as multiplayer too, since someone else is there.
 */
function modesFromCats(ids: number[]): PlayModes | undefined {
  if (!ids.length) return undefined;
  const has = (...want: number[]) => want.some((n) => ids.includes(n));
  const modes: PlayModes = {
    single: has(2),
    multi: has(1, 36, 37, 38, 39, 9),
    coop: has(9, 38, 39)
  };
  return modes.single || modes.multi || modes.coop ? modes : undefined;
}

/** How a store item can be played. Undefined when the item carries no category data at all. */
function modesOf(it: any): PlayModes | undefined {
  const c = it?.categories;
  const lists = c && [c.supported_player_categoryids, c.feature_categoryids, c.controller_categoryids].filter(Array.isArray);
  return lists?.length ? modesFromCats(lists.flat().map(Number)) : undefined;
}

/** A store item's genres from its user tags. Undefined when Steam sent no tags (not a game, or not answered). */
function genresOf(it: any): string[] | undefined {
  if (Array.isArray(it?.tags) && it.tags.length) return genresFromTags(it.tags);
  if (Array.isArray(it?.tagids) && it.tagids.length) return genresFromTagIds(it.tagids.map(Number));
  return undefined;
}

/** Steam store category ids: 28 is full controller support, 18 is partial. */
function padFromCats(ids: number[]): PadSupport {
  return ids.includes(28) ? 'full' : ids.includes(18) ? 'partial' : 'none';
}

/** Reads controller support out of a store item. Returns undefined when the item carries no category data at all. */
function padOf(it: any): PadSupport | undefined {
  const c = it?.categories;
  const lists = c && [c.controller_categoryids, c.feature_categoryids, c.supported_player_categoryids].filter(Array.isArray);
  if (lists?.length) {
    const p = padFromCats(lists.flat().map(Number));
    if (p !== 'none') return p;
  }
  // Steam Deck rating as a second opinion: Verified games play fully on a controller.
  const deck = Number(it?.platforms?.steam_deck_compat_category);
  if (deck === 3) return 'full';
  if (deck === 2) return 'partial';
  return lists?.length ? 'none' : undefined;
}

/**
 * Slower per-game lookup on the store page data, for games the bulk call said nothing about. One
 * request answers both questions, so controller support and the play modes come back together.
 */
export async function steamFacts(appid: number): Promise<{ controller?: PadSupport; modes?: PlayModes; genres?: string[] }> {
  try {
    const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=categories,genres`);
    if (!r.ok) return {};
    const j: any = await r.json();
    const d = j?.[appid];
    if (!d?.success) return {};
    const cats = Array.isArray(d.data?.categories) ? d.data.categories : [];
    const ids = cats.map((x: any) => Number(x.id));
    const genres = Array.isArray(d.data?.genres) ? genresFromSteamGenres(d.data.genres.map((x: any) => String(x.description ?? ''))) : undefined;
    return { controller: padFromCats(ids), modes: modesFromCats(ids), genres };
  } catch {
    return {};
  }
}

/** Finds the Steam store entry for a game from another store, by exact title. Cached for a week. */
export async function steamMatch(title: string): Promise<number | undefined> {
  const key = `match:${normTitle(title)}`;
  const c = await getInfoCache(key);
  if (c && Date.now() - c.at < 7 * 86400000) return c.data ?? undefined;
  let id: number | undefined;
  try {
    const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(title)}&l=english&cc=US`);
    const j: any = await r.json();
    const want = normTitle(title);
    id = (j?.items ?? []).find((i: any) => normTitle(i.name) === want)?.id;
  } catch {
    return undefined; // don't cache network failures
  }
  await setInfoCache(key, id ?? null);
  return id;
}
