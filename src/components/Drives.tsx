import { useEffect, useRef, useState } from 'react';
import { useWhileVisible } from '../lib/awake';
import type { DriveInfo } from '../../shared/types';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { Icon } from './Icon';

/** Bytes as the size people expect to read on a drive: 184 GB, 1.2 TB. */
export function size(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1000) return `${(gb / 1024).toFixed(gb / 1024 >= 10 ? 0 : 1)} TB`;
  if (gb >= 10) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/**
 * Reads the drives when the panel appears, and every two minutes after that while Lumen is on
 * screen. Behind a game it reads nothing at all, and picks up again the moment you come back.
 */
export function useDrives(on = true): DriveInfo[] {
  const [list, setList] = useState<DriveInfo[]>([]);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  useWhileVisible(() => {
    if (!on) return;
    api.drives().then((d) => alive.current && setList(d)).catch(() => {});
  }, 120000, [on]);
  return list;
}

/** How full a drive is: full enough to warn about at 90%, tight at 80%. */
function state(d: DriveInfo): string {
  const used = 1 - d.free / Math.max(1, d.total);
  return used >= 0.9 ? 'full' : used >= 0.8 ? 'tight' : '';
}

export function DriveRow({ d, games, used: gameBytes }: { d: DriveInfo; games?: number; used?: number }) {
  const used = Math.min(100, Math.max(0, (1 - d.free / Math.max(1, d.total)) * 100));
  return (
    <div className={`drive ${state(d)}`} title={`${d.letter} ${d.label} · ${size(d.free)} ${t('free')} · ${size(d.total)}`}>
      <div className="drive-head">
        <Icon name={d.removable ? 'usb' : 'disk'} size={14} />
        <b>{d.letter}</b>
        {d.label && <span className="drive-name">{d.label}</span>}
        <span className="drive-free">{size(d.free)}</span>
      </div>
      <div className="drive-bar"><i style={{ width: `${used}%` }} /></div>
      <small>{t('{free} free of {total}', { free: size(d.free), total: size(d.total) })}{games ? ` · ${t('{n} games here', { n: games })}` : ''}{gameBytes ? ` · ${t('games use {size}', { size: size(gameBytes) })}` : ''}</small>
    </div>
  );
}

/** The list of drives, used in the sidebar, in Settings and on the Big Screen menu. */
export function Drives({ compact, counts, bytes }: { compact?: boolean; counts?: Record<string, number>; bytes?: Record<string, number> }) {
  const drives = useDrives();
  if (!drives.length) return null;
  return (
    <div className={`drives ${compact ? 'compact' : ''}`}>
      {drives.map((d) => <DriveRow key={d.letter} d={d} games={counts?.[d.letter]} used={bytes?.[d.letter]} />)}
    </div>
  );
}

/** How many of your installed games sit on each drive, counted from their install folders. */
export function driveCounts(games: { installed?: boolean; installDir?: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of games) {
    const m = /^([A-Za-z]:)/.exec(g.installDir ?? '');
    if (!g.installed || !m) continue;
    const key = m[1].toUpperCase();
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** How much room your installed games take on each drive, from the sizes known so far. */
export function driveBytes(games: { installed?: boolean; installDir?: string; size?: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const g of games) {
    const m = /^([A-Za-z]:)/.exec(g.installDir ?? '');
    if (!g.installed || !m || !g.size) continue;
    const key = m[1].toUpperCase();
    out[key] = (out[key] ?? 0) + g.size;
  }
  return out;
}

/**
 * Your installed games, biggest first, with a bar each against the biggest. Games whose size is not
 * known yet are counted underneath, so a short list says why it is short.
 */
export function GameSizes({ games, limit = 15 }: { games: { id: string; title: string; installed?: boolean; installDir?: string; size?: number; overrides: { title?: string; hidden?: boolean } }[]; limit?: number }) {
  const [all, setAll] = useState(false);
  const installed = games.filter((g) => g.installed);
  const known = installed.filter((g) => g.size).sort((a, b) => b.size! - a.size!);
  if (!installed.length) return null;
  const total = known.reduce((n, g) => n + g.size!, 0);
  const top = known[0]?.size ?? 1;
  const shown = all ? known : known.slice(0, limit);
  const waiting = installed.length - known.length;
  return (
    <div className="game-sizes">
      {known.length > 0 && <p className="game-sizes-total">{t('{n} games take {size} in all', { n: known.length, size: size(total) })}</p>}
      {shown.map((g) => (
        <div key={g.id} className="game-size" title={g.installDir}>
          <span className="game-size-name">{g.overrides.title || g.title}</span>
          <span className="game-size-bar"><i style={{ width: `${Math.max(2, (g.size! / top) * 100)}%` }} /></span>
          <b>{size(g.size!)}</b>
          <small>{/^([A-Za-z]:)/.exec(g.installDir ?? '')?.[1]?.toUpperCase() ?? ''}</small>
        </div>
      ))}
      {known.length > limit && <button className="btn small" onClick={() => setAll(!all)}>{all ? t('Show fewer') : t('Show all {n}', { n: known.length })}</button>}
      {waiting > 0 && <p className="hint">{t('{n} more not measured yet', { n: waiting })}</p>}
    </div>
  );
}
