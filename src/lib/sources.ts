import type { SourceId } from '../../shared/types';

export const SOURCES: Record<SourceId, { name: string; short: string; color: string }> = {
  steam: { name: 'Steam', short: 'ST', color: '#4f8fd6' },
  epic: { name: 'Epic Games', short: 'EP', color: '#6b6b78' },
  gog: { name: 'GOG', short: 'GG', color: '#a35bd6' },
  ea: { name: 'EA app', short: 'EA', color: '#ff5a5a' },
  ubisoft: { name: 'Ubisoft Connect', short: 'UB', color: '#3a8bff' },
  xbox: { name: 'Xbox / Microsoft Store', short: 'XB', color: '#3fae4a' },
  battlenet: { name: 'Battle.net', short: 'BN', color: '#26a5f2' },
  amazon: { name: 'Amazon Games', short: 'AG', color: '#ff9f1c' },
  quiver: { name: 'Quiver Launcher', short: 'QV', color: '#59c3a0' },
  recomp: { name: 'RecompLauncher', short: 'RC', color: '#c77dff' },
  manual: { name: 'Added by you', short: 'ME', color: '#c9b38a' }
};

/**
 * The look-up every screen uses, and the reason it is a function rather than the record itself: a
 * library written by a newer Lumen can hold a game from a launcher this build has never heard of,
 * and `SOURCES[that].name` would throw and take the whole screen down with it. One unknown game is
 * not worth a blank window, so an unknown source gets a plain grey badge and its own id as a name.
 */
const UNKNOWN = { name: 'Other', short: '?', color: '#8a8a94' };
export function sourceInfo(id: SourceId | string): { name: string; short: string; color: string } {
  const known = SOURCES[id as SourceId];
  if (known) return known;
  // Something like "recomp" reads better capitalised than as "Other" while it is still unknown.
  return { ...UNKNOWN, name: id ? id.charAt(0).toUpperCase() + id.slice(1) : UNKNOWN.name };
}

/** The launchers whose games belong on the Emulation tab: ports, recomps and fan projects. */
export const EMULATION_SOURCES: SourceId[] = ['quiver', 'recomp'];
export const isEmulation = (source: SourceId): boolean => EMULATION_SOURCES.includes(source);

export const SOURCE_ORDER: SourceId[] = ['steam', 'epic', 'gog', 'ea', 'ubisoft', 'xbox', 'battlenet', 'amazon', 'quiver', 'recomp', 'manual'];
