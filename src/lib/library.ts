import type { Artwork, Game, Settings, SortKey } from '../../shared/types';
import { GENRES } from '../../shared/genres';
import { t } from './i18n';

export const titleOf = (g: Game) => g.overrides.title || g.title;
export const artOf = (g: Game): Artwork => ({ ...g.art, ...(g.overrides.art ?? {}) });
/** Play time: the larger of what the launcher reports and what Lumen tracked itself. */
export const minutesOf = (g: Game) => Math.max(g.stats?.minutes ?? 0, g.overrides.playMinutes ?? 0);
export const lastPlayedOf = (g: Game) => Math.max(g.stats?.lastPlayed ?? 0, g.overrides.lastPlayed ?? 0) || undefined;

/** Bytes a game takes on disk, only while it is installed. Undefined when not known yet. */
export const sizeOf = (g: Game): number | undefined => (g.installed && g.size ? g.size : undefined);

export function sortGames(games: Game[], key: SortKey): Game[] {
  const list = [...games];
  const byTitle = (a: Game, b: Game) => titleOf(a).localeCompare(titleOf(b), undefined, { sensitivity: 'base', numeric: true });
  switch (key) {
    case 'recent':
      return list.sort((a, b) => (lastPlayedOf(b) ?? 0) - (lastPlayedOf(a) ?? 0) || byTitle(a, b));
    case 'added':
      return list.sort((a, b) => (b.overrides.addedAt ?? 0) - (a.overrides.addedAt ?? 0) || byTitle(a, b));
    case 'playtime':
      return list.sort((a, b) => minutesOf(b) - minutesOf(a) || (b.overrides.playCount ?? 0) - (a.overrides.playCount ?? 0) || (lastPlayedOf(b) ?? 0) - (lastPlayedOf(a) ?? 0) || byTitle(a, b));
    case 'size':
      return list.sort((a, b) => (sizeOf(b) ?? -1) - (sizeOf(a) ?? -1) || byTitle(a, b));
    case 'source':
      return list.sort((a, b) => a.source.localeCompare(b.source) || byTitle(a, b));
    default:
      return list.sort(byTitle);
  }
}

export function recentGames(games: Game[], n = 12) {
  return games.filter((g) => lastPlayedOf(g) && !g.overrides.hidden).sort((a, b) => lastPlayedOf(b)! - lastPlayedOf(a)!).slice(0, n);
}

/**
 * What arrived lately: everything added in the last `days`, newest first. A library nobody has
 * touched in a while would leave the row empty and say nothing useful, so when that window holds
 * too little, the newest few are shown anyway.
 */
export function newGames(games: Game[], days = 30, atLeast = 24): Game[] {
  const list = sortGames(games.filter((g) => !g.overrides.hidden), 'added');
  const since = Date.now() - days * 86400000;
  const fresh = list.filter((g) => (g.overrides.addedAt ?? 0) >= since);
  return fresh.length >= atLeast ? fresh : list.slice(0, Math.max(fresh.length, atLeast));
}

/**
 * Games you play on your own, as the Steam store lists them. A game nobody has looked up yet has
 * no modes at all and is left out rather than guessed at.
 */
export function singlePlayer(games: Game[]): Game[] {
  return games.filter((g) => g.modes?.single && !g.overrides.hidden);
}

/** How many games in a list have been looked up at all, so an empty row can say why. */
export function modesKnown(games: Game[]): number {
  return games.filter((g) => g.modes).length;
}

/** A game's genre tabs: the player's own choice when there is one, otherwise what the Steam tags said. */
export const genresOf = (g: Game): string[] => g.overrides.genres ?? g.genres ?? [];

/** What a genre tab is called: the player's own name for it, or the genre in the chosen language. */
export const genreName = (id: string, s?: Pick<Settings, 'genreNames'>) => s?.genreNames?.[id]?.trim() || t(id);

export function inGenre(games: Game[], id: string): Game[] {
  return games.filter((g) => genresOf(g).includes(id));
}

/**
 * The genre tabs to show, in Lumen's fixed order: the ones switched on that hold at least one game.
 * Empty when the player turned genre tabs off.
 */
export function genreTabs(games: Game[], s: Pick<Settings, 'genreTabs' | 'genreNames' | 'genresHidden'>): { id: string; name: string; games: Game[] }[] {
  if (s.genreTabs === false) return [];
  const hidden = s.genresHidden ?? [];
  return GENRES.filter((id) => !hidden.includes(id))
    .map((id) => ({ id, name: genreName(id, s), games: inGenre(games, id) }))
    .filter((x) => x.games.length);
}

/** Puts a game in a genre tab or takes it out. The first change copies the detected genres, so moving one keeps the others. */
export function toggleGenre(g: Game, id: string): string[] {
  const cur = genresOf(g);
  return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
}

/** Puts a game in one of the player's own tabs or takes it out. */
export function toggleCategory(g: Game, c: string): string[] {
  const cur = g.overrides.categories ?? [];
  return cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c];
}

export function mostPlayed(games: Game[], n = 14) {
  return games.filter((g) => minutesOf(g) > 0 && !g.overrides.hidden).sort((a, b) => minutesOf(b) - minutesOf(a)).slice(0, n);
}

export function matches(g: Game, q: string) {
  if (!q) return true;
  const s = q.toLowerCase();
  return titleOf(g).toLowerCase().includes(s) || (g.overrides.categories ?? []).some((c) => c.toLowerCase().includes(s)) || genresOf(g).some((c) => c.toLowerCase() === s);
}

export function timeAgo(ts?: number): string {
  if (!ts) return t('Never');
  const d = Date.now() - ts;
  const m = Math.round(d / 60000);
  if (m < 1) return t('Just now');
  if (m < 60) return t('{n} min ago', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('{n} h ago', { n: h });
  const days = Math.round(h / 24);
  if (days < 30) return t('{n} d ago', { n: days });
  return new Date(ts).toLocaleDateString();
}

export function playtime(mins?: number): string {
  if (!mins) return '—';
  if (mins < 60) return t('{n} min', { n: mins });
  return t('{n} h', { n: (mins / 60).toFixed(mins < 600 ? 1 : 0) });
}

/** A stable hue per title so fallback covers look varied but don't change between runs. */
export function hueFor(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

/**
 * Whether "Remove from library" is offered for a game: anything you added by hand, and any game
 * that is not on this PC. An installed launcher game is not, since its launcher would only bring it back.
 */
export const canForget = (g: Game) => g.source === 'manual' || !g.installed;

/** Games added by hand whose program has gone from this PC. */
export const goneManual = (games: Game[]) => games.filter((g) => g.source === 'manual' && !g.installed);
