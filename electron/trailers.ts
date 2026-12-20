// A game's trailer, for playing silently behind the selected game.
//
// Steam stopped giving plain MP4/WebM files for trailers in 2025: the store API now hands out
// DASH and HLS streams only (`dash_h264`, `hls_h264`). Lumen plays the DASH one itself, through
// Media Source Extensions in the page (src/lib/dash.ts), so no player library is needed.
import type { Game, Trailer } from '../shared/types';
import { getInfoCache, setInfoCache } from './store';
import { gameInfo } from './info';

const DAY = 24 * 3600 * 1000;

/** The first featured trailer of a Steam app. Cached a day: the stream addresses carry a timestamp that Steam rotates. */
export async function steamTrailer(appid: number): Promise<Trailer | null> {
  const key = `trailer:${appid}`;
  const c = await getInfoCache(key);
  if (c && Date.now() - c.at < DAY) return c.data;
  const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=movies`);
  if (!r.ok) return c?.data ?? null;
  const j: any = await r.json();
  const movies: any[] = j?.[appid]?.success && Array.isArray(j[appid].data?.movies) ? j[appid].data.movies : [];
  const m = movies.find((x) => x.highlight && x.dash_h264) ?? movies.find((x) => x.dash_h264);
  const out: Trailer | null = m ? { name: m.name, dash: m.dash_h264, thumb: m.thumbnail } : null;
  await setInfoCache(key, out);
  return out;
}

/** The trailer for a game in the library, found through its Steam store match (any launcher). */
export async function trailerFor(g: Game): Promise<Trailer | null> {
  const info = await gameInfo(g).catch(() => null);
  if (!info?.steamAppId) return null;
  return steamTrailer(info.steamAppId).catch(() => null);
}
