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

/**
 * The page asks for `lumen-trailer://<host>/<path>` and this fetches `https://<host>/<path>` from
 * the main process. On Coki's PC the page's own fetch of Steam's video host failed ("Failed to
 * fetch") while the main process reached Steam fine, so the stream goes the way that works, and
 * CORS no longer matters at all. Only Steam's own hosts are passed through.
 */
export async function trailerRequest(url: string): Promise<Response> {
  const u = new URL(url);
  if (!/(^|\.)steamstatic\.com$/i.test(u.hostname)) return new Response('Not a Steam trailer', { status: 403 });
  try {
    const r = await fetch(`https://${u.hostname}${u.pathname}${u.search}`);
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('content-type') ?? 'application/octet-stream' } });
  } catch (e) {
    return new Response(String(e instanceof Error ? e.message : e), { status: 502 });
  }
}

/** The address the page plays: Steam's stream, routed through the main process. */
export const viaLumen = (dash: string) => dash.replace(/^https:\/\//i, 'lumen-trailer://');

/** The trailer for a game in the library, found through its Steam store match (any launcher). */
export async function trailerFor(g: Game): Promise<Trailer | null> {
  const info = await gameInfo(g).catch(() => null);
  if (!info?.steamAppId) return null;
  const t = await steamTrailer(info.steamAppId).catch(() => null);
  return t ? { ...t, dash: viaLumen(t.dash) } : null;
}
