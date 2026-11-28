// "What's happening": the gaming headlines, the week's new releases, and the games the whole world
// is playing right now.
//
// The headlines come from Google News' gaming topic, which is the whole industry rather than the
// Steam pages of the player's own games. The other two come from Steam's own public services. All
// of it needs no key and no account, and nothing about the player is sent: the Google call carries
// only a topic and a language, and the Steam fallback below only the app ids of games already in
// the library.
import type { PulseItem, PulseKind } from '../shared/types';
import { app } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { getLibrary, getSettings } from './store';
import { gamingNews, newsAboutGames } from './gnews';
import { newsLang, readableIn } from './newslang';
import { steamItems } from './steamstore';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const TTL = 30 * 60 * 1000; // half an hour is plenty: none of this changes by the minute
const NEWS_TTL = 8 * 60 * 1000; // headlines are the one list worth asking about often
const cache = new Map<PulseKind, { at: number; items: PulseItem[] }>();

const header = (appid: number | string) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`;
const storeUrl = (appid: number | string) => `https://store.steampowered.com/app/${appid}/`;

/** Steam's news bodies are BBCode and HTML. The card only has room for a line of plain text. */
function plain(s: string, max = 180): string {
  const text = (s ?? '')
    .replace(/\[\/?[a-z][^\]]*\]/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const agoOf = (seconds: number) => {
  const mins = Math.max(1, Math.round((Date.now() - seconds * 1000) / 60000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
};

const played = (g: { stats?: { lastPlayed?: number }; overrides: { lastPlayed?: number } }) =>
  Math.max(g.stats?.lastPlayed ?? 0, g.overrides.lastPlayed ?? 0);

/**
 * The gaming headlines, from Google News. Should that feed be unreachable, the news of the player's
 * own Steam games stands in: older and narrower, but better than an empty card.
 */
async function news(): Promise<PulseItem[]> {
  const lang = newsLang((await getSettings()).newsLanguage, app.getLocale?.() ?? 'en');
  const lib = await getLibrary().catch(() => ({ games: [] as any[] }));
  // The games this player actually plays, which is what their news should mostly be about.
  const mine = lib.games
    .filter((g: any) => !g.overrides?.hidden)
    .sort((a: any, b: any) => played(b) - played(a))
    .slice(0, 5)
    .map((g: any) => (g.overrides?.title ?? g.title) as string)
    .filter(Boolean);
  // All three at once: the industry's headlines, headlines about the player's own games, and
  // Steam's own announcements for them. One feed on its own runs out of new things to say within
  // a day, and the card is meant to be different every time it is looked at.
  const [industry, aboutMine, steam] = await Promise.all([
    gamingNews(lang).catch(() => [] as PulseItem[]),
    mine.length ? newsAboutGames(mine, lang).catch(() => [] as PulseItem[]) : Promise.resolve([] as PulseItem[]),
    ownGameNews().catch(() => [] as PulseItem[])
  ]);
  return freshestFirst([...aboutMine, ...industry, ...steam]);
}

/** Newest first, with the same story dropped however many feeds carried it. */
function freshestFirst(items: PulseItem[]): PulseItem[] {
  const byId = new Set<string>();
  const byTitle = new Set<string>();
  const out: PulseItem[] = [];
  for (const i of items.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) {
    const title = i.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (byId.has(i.id) || byTitle.has(title)) continue;
    byId.add(i.id);
    byTitle.add(title);
    out.push(i);
  }
  return out.slice(0, 60);
}

/**
 * Which headlines have already been put in front of this player, and when. Without this the same
 * three stories sit on the card all week, because they stay the newest ones in the feed: with it,
 * anything not yet seen is shown first and what was seen longest ago comes round again after.
 * Kept in a small file so closing Lumen does not start the repetition over.
 */
const SEEN_MAX = 400;
let seen: Map<string, number> | null = null;

function seenPath(): string {
  return join(app.getPath('userData'), 'news-seen.json');
}

async function loadSeen(): Promise<Map<string, number>> {
  if (seen) return seen;
  try {
    const raw = JSON.parse(await readFile(seenPath(), 'utf8')) as Record<string, number>;
    seen = new Map(Object.entries(raw));
  } catch {
    seen = new Map();
  }
  return seen;
}

async function saveSeen(map: Map<string, number>): Promise<void> {
  // Oldest entries go first, so the file cannot grow for ever.
  const kept = [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, SEEN_MAX);
  seen = new Map(kept);
  await writeFile(seenPath(), JSON.stringify(Object.fromEntries(kept)), 'utf8').catch(() => undefined);
}

/** Unseen headlines first, then the ones seen longest ago; the newest wins inside each group. */
async function unseenFirst(items: PulseItem[]): Promise<PulseItem[]> {
  if (items.length < 2) return items;
  const map = await loadSeen();
  const order = [...items].sort((a, b) => {
    const sa = map.get(a.id) ?? 0;
    const sb = map.get(b.id) ?? 0;
    if (sa !== sb) return sa - sb; // never shown (0) first, then least recently shown
    return (b.at ?? 0) - (a.at ?? 0);
  });
  // Only what the card can actually show counts as seen, and never more than half a short list,
  // or a single glance would burn the lot and leave nothing new for the next one.
  const window = Math.max(1, Math.min(8, Math.ceil(order.length / 2)));
  // Stamped so the one shown first comes back last: the list turns over instead of settling.
  const now = Date.now();
  order.slice(0, window).forEach((i, n) => map.set(i.id, now + window - n));
  void saveSeen(map);
  return order;
}

/** News for the Steam games in your library, newest first, at most one item per game. */
async function ownGameNews(): Promise<PulseItem[]> {
  const lib = await getLibrary();
  const mine = lib.games
    .filter((g) => g.source === 'steam' && /^\d+$/.test(g.sourceGameId) && !g.overrides.hidden)
    .sort((a, b) => played(b) - played(a))
    .slice(0, 12);
  if (!mine.length) return [];
  const lang = newsLang((await getSettings()).newsLanguage, app.getLocale?.() ?? 'en');
  const month = Date.now() / 1000 - 45 * 86_400;
  const out: PulseItem[] = [];
  await Promise.all(mine.map(async (g) => {
    try {
      // Several items per game, because the newest one is often in a language this player does
      // not read, and the same announcement is usually posted again in others.
      const url = `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${g.sourceGameId}&count=8&maxlength=400&format=json`;
      const r = await fetch(url, { headers: { 'User-Agent': UA } });
      if (!r.ok) return;
      const j: any = await r.json();
      const fresh = (j?.appnews?.newsitems ?? []).filter((n: any) => n?.title && n.date > month);
      const item = fresh.find((n: any) => readableIn(`${n.title} ${plain(n.contents, 400)}`, lang));
      if (!item) return;
      const sub = plain(item.contents);
      out.push({
        id: `news:${item.gid ?? `${g.sourceGameId}:${item.date}`}`,
        title: item.title,
        sub: readableIn(sub, lang) ? sub : undefined,
        meta: `${g.overrides.title ?? g.title} · ${agoOf(Number(item.date))}`,
        image: header(g.sourceGameId),
        url: item.url || storeUrl(g.sourceGameId),
        at: Number(item.date) * 1000
      });
    } catch {
      /* one game's feed failing should not take the rest down */
    }
  }));
  return out.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 8);
}

/** What came out on Steam in the last days. */
async function releases(): Promise<PulseItem[]> {
  const r = await fetch('https://store.steampowered.com/api/featuredcategories?l=english', { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`Steam returned ${r.status}`);
  const j: any = await r.json();
  const seen = new Set<number>();
  return (j?.new_releases?.items ?? [])
    .filter((i: any) => i?.id && i.type === 0 && !seen.has(i.id) && seen.add(i.id))
    .slice(0, 10)
    .map((i: any) => ({
      id: `new:${i.id}`,
      title: i.name,
      meta: i.final_price === 0 ? 'Free to play' : undefined,
      image: i.header_image || i.large_capsule_image || header(i.id),
      url: storeUrl(i.id)
    }));
}

/** Steam's own most played chart, with the names and artwork filled in from the store service. */
async function world(): Promise<PulseItem[]> {
  const r = await fetch('https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/', { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`Steam returned ${r.status}`);
  const j: any = await r.json();
  const ranks = (j?.response?.ranks ?? []).slice(0, 10);
  if (!ranks.length) return [];
  const names = await steamItems(ranks.map((x: any) => Number(x.appid)).filter(Boolean)).catch(() => new Map());
  const players = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M playing` : n >= 1000 ? `${Math.round(n / 1000)}k playing` : `${n} playing`);
  return ranks.map((x: any, i: number) => ({
    id: `world:${x.appid}`,
    title: names.get(Number(x.appid))?.name ?? `App ${x.appid}`,
    meta: `#${x.rank ?? i + 1} · ${players(Number(x.concurrent_in_game ?? x.peak_in_game ?? 0))}`,
    image: names.get(Number(x.appid))?.art.icon ?? header(x.appid),
    url: storeUrl(x.appid)
  }));
}

/**
 * One list for the vibes card. A failed call keeps the last good list rather than emptying the
 * card, since a few hours old headlines still read better than nothing.
 */
export async function pulse(kind: PulseKind, refresh = false): Promise<PulseItem[]> {
  const hit = cache.get(kind);
  const ttl = kind === 'news' ? NEWS_TTL : TTL;
  const fresh = !refresh && hit && Date.now() - hit.at < ttl;
  let items = fresh ? hit!.items : [];
  if (!items.length) {
    try {
      items = kind === 'news' ? await news() : kind === 'releases' ? await releases() : await world();
      if (items.length) cache.set(kind, { at: Date.now(), items });
    } catch {
      items = [];
    }
  }
  if (!items.length) items = hit?.items ?? [];
  // Even when the feed itself has nothing new, the card shows a different part of it each time.
  return kind === 'news' ? unseenFirst(items) : items;
}
