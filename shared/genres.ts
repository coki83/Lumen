// What kind of game something is, for the automatic genre tabs. The Steam store's user tags say it
// best ("Racing", "FPS", "Souls-like"), and its bulk item call returns them, heaviest first, in the
// same request that already brings the artwork, so knowing a game's genre costs no extra request.
// Many tags fold into one plain tab: Driving and Automobile Sim are both "Racing".

/** Lumen's genre tabs, in the order they are listed. The id is also the English name. */
export const GENRES = [
  'Racing', 'Shooter', 'Action', 'Adventure', 'RPG', 'Fighting', 'Sports', 'Strategy',
  'Simulation', 'Horror', 'Survival', 'Platformer', 'Puzzle', 'Casual'
] as const;
export type Genre = (typeof GENRES)[number];

/** Steam tag ids (IStoreService/GetTagList, checked 2026-12-13) for each genre. */
const TAGS: Record<Genre, number[]> = {
  Racing: [699, 1644, 1100687, 7622, 11104], // Racing, Driving, Automobile Sim, Offroad, Vehicular Combat
  Shooter: [1774, 1663, 3814, 353880, 620519, 5547, 176981, 4255], // Shooter, FPS, Third-Person, Looter, Hero, Arena, Battle Royale, Shoot 'Em Up
  Action: [19, 1646, 4158], // Action, Hack and Slash, Beat 'em up
  Adventure: [21, 1698, 4106, 5900], // Adventure, Point & Click, Action-Adventure, Walking Simulator
  RPG: [122, 4231, 4434, 4474, 29482, 10695, 1754], // RPG, Action RPG, JRPG, CRPG, Souls-like, Party-Based, MMORPG
  Fighting: [1743, 4736, 6506, 6915], // Fighting, 2D Fighter, 3D Fighter, Martial Arts
  Sports: [701, 1254546, 1746, 7038, 5914, 1753, 324176, 5727, 1254552, 12190, 47827],
  Strategy: [9, 1676, 1741, 4364, 1670, 1645, 4328, 3813, 14139], // Strategy, RTS, Turn-Based, Grand, 4X, Tower Defense, City Builder, tactics
  Simulation: [599, 15045, 87918, 16598, 10235, 220585, 12472], // Simulation, Flight, Farming, Space Sim, Life Sim, Colony Sim, Management
  Horror: [1667, 3978, 1721], // Horror, Survival Horror, Psychological Horror
  Survival: [1662, 1702], // Survival, Crafting
  Platformer: [1625, 5379, 5395, 1628, 3877], // Platformer, 2D, 3D, Metroidvania, Precision
  Puzzle: [1664],
  Casual: [597, 5350, 7178] // Casual, Family Friendly, Party Game
};
const BY_TAG = new Map<number, Genre>(Object.entries(TAGS).flatMap(([g, ids]) => ids.map((id) => [id, g as Genre] as [number, Genre])));

/** The store page's own coarse genres, for games looked up one at a time. */
const BY_STEAM_GENRE: Record<string, Genre> = {
  racing: 'Racing', action: 'Action', adventure: 'Adventure', rpg: 'RPG', sports: 'Sports',
  strategy: 'Strategy', simulation: 'Simulation', casual: 'Casual'
};

/**
 * A game's genres from its Steam tags, heaviest first. Only tags at least half as strong as the
 * strongest count, so a racing game that players also call "adventure" now and then stays Racing.
 * At most three. An empty list means it was looked up and nothing fitted.
 */
export function genresFromTags(tags: { tagid: number; weight?: number }[]): Genre[] {
  const top = tags[0]?.weight ?? 0;
  const out: Genre[] = [];
  for (const t of tags) {
    if (top && (t.weight ?? 0) < top * 0.5) break;
    const g = BY_TAG.get(Number(t.tagid));
    if (g && !out.includes(g)) out.push(g);
    if (out.length === 3) break;
  }
  return out;
}

/** The same from a list of bare tag ids, already in Steam's order (no weights). */
export function genresFromTagIds(ids: number[]): Genre[] {
  return genresFromTags(ids.slice(0, 6).map((tagid) => ({ tagid })));
}

/**
 * From the store page's genre names ("Racing", "Action", "Indie"...). Steam lists them in a fixed
 * order, not by how much they fit, so the narrow ones win (a game filed under Action, Adventure and
 * Racing is a racing game) and only two are kept. Indie and the like say nothing about play.
 */
const STEAM_GENRE_RANK: Genre[] = ['Racing', 'Sports', 'Strategy', 'RPG', 'Simulation', 'Adventure', 'Action', 'Casual'];
export function genresFromSteamGenres(names: string[]): Genre[] {
  const found = new Set(names.map((n) => BY_STEAM_GENRE[n.trim().toLowerCase()]).filter(Boolean));
  return STEAM_GENRE_RANK.filter((g) => found.has(g)).slice(0, 2);
}

/** Icons for the sidebar rows. */
export const GENRE_ICON: Record<string, string> = {
  Racing: 'bolt', Shooter: 'trophy', Action: 'joystick', Adventure: 'sun', RPG: 'medal', Fighting: 'heart',
  Sports: 'trophy', Strategy: 'grid', Simulation: 'monitor', Horror: 'moon', Survival: 'cloud',
  Platformer: 'shelves', Puzzle: 'sparkle', Casual: 'heart'
};
