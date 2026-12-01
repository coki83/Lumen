import { memo, useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Icon } from './Icon';
import type { CardStyle, Game } from '../../shared/types';
import { artOf, hueFor, titleOf } from '../lib/library';
import { SOURCES, sourceInfo } from '../lib/sources';
import { t } from '../lib/i18n';
import { downloadLabel, downloadShort, downloadWaiting, useDownloadFor, useLumen } from '../lib/store';

const STEAM_ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps';

/** Candidate cover URLs, best first. Each one that fails to load moves on to the next. */
export function coverChain(g: Game): string[] {
  const a = artOf(g);
  if (g.overrides.art?.cover) return [g.overrides.art.cover, ...(g.art.cover ? [g.art.cover] : [])];
  const list = [a.cover, ...(g.art.alts ?? [])];
  if (g.source === 'steam' && /^\d+$/.test(g.sourceGameId)) {
    const id = g.sourceGameId;
    list.push(a.cover?.replace('_2x.jpg', '.jpg'), `${STEAM_ASSETS}/${id}/library_600x900_2x.jpg`, `${STEAM_ASSETS}/${id}/library_600x900.jpg`);
  }
  return [...new Set(list.filter(Boolean) as string[])];
}

/** Wide artwork candidates, best first, and after them the covers the desktop view uses. */
export function wideChain(g: Game): { url: string; cover: boolean }[] {
  const a = artOf(g);
  const steamHeader = g.source === 'steam' && /^\d+$/.test(g.sourceGameId) ? `${STEAM_ASSETS}/${g.sourceGameId}/header.jpg` : undefined;
  const wide = [...new Set([a.hero, a.icon, steamHeader].filter(Boolean) as string[])];
  return [...wide.map((url) => ({ url, cover: false })), ...coverChain(g).filter((u) => !wide.includes(u)).map((url) => ({ url, cover: true }))];
}

/**
 * What is printed on the disc of the DVD style. A real disc carries its own artwork, never the
 * picture already on the front of the case, so this takes the best picture the game has that is
 * not the one on the front: the wide artwork behind a cover, the cover behind wide artwork, and
 * the game's logo when that is all there is. With nothing else to use it gives nothing back, and
 * the disc stays bare silver, which still reads better than the same cover printed twice.
 */
export function discArtOf(g: Game, front?: string, preferCover = false): string | undefined {
  const a = artOf(g);
  const steamHeader = g.source === 'steam' && /^\d+$/.test(g.sourceGameId) ? `${STEAM_ASSETS}/${g.sourceGameId}/header.jpg` : undefined;
  const wide = [a.hero, steamHeader, a.icon];
  const covers = coverChain(g);
  const list = (preferCover ? [...covers, ...wide] : [...wide, ...covers]).concat(a.logo);
  return (list.filter(Boolean) as string[]).find((u) => u !== front);
}

export function SourceBadge({ source }: { source: Game['source'] }) {
  const s = sourceInfo(source);
  const { icons } = useLumen();
  const icon = icons[source];
  if (icon) return <img className="badge-icon" src={icon} alt={s.name} title={s.name} draggable={false} />;
  return (
    <span className="badge" style={{ ['--b' as any]: s.color }} title={s.name}>
      {s.short}
    </span>
  );
}

export function FallbackArt({ g, wide = false, bare = false, under = false }: { g: Game; wide?: boolean; bare?: boolean; under?: boolean }) {
  const a = artOf(g);
  const h = hueFor(titleOf(g));
  const steamHeader = g.source === 'steam' && /^\d+$/.test(g.sourceGameId) ? `${STEAM_ASSETS}/${g.sourceGameId}/header.jpg` : undefined;
  const bg = under ? undefined : a.hero || a.icon || steamHeader;
  return (
    <div
      className={`fallback ${wide ? 'wide' : ''}`}
      style={{ ['--h' as any]: h, backgroundImage: bg ? `linear-gradient(180deg, transparent 30%, rgba(0,0,0,.75)), url("${bg}")` : undefined }}
    >
      {bare ? null : a.logo ? <img className="fb-logo" src={a.logo} alt="" draggable={false} /> : <span className="fb-title">{titleOf(g)}</span>}
    </div>
  );
}

/** The disc inside a DVD case: bare silver, or silver with the game's other artwork printed on it. */
export function Disc({ art }: { art?: string }) {
  return (
    <i className="dvd-disc" aria-hidden style={art ? ({ ['--disc-art' as any]: `url("${art}")` }) : undefined}>
      {art && <i className="dvd-face" />}
    </i>
  );
}

/**
 * One game tile. It is memoised, so a library of a thousand games is not re-rendered because one
 * of them was picked: the views that draw many tiles hand it the same handler objects each time.
 */
/**
 * Turns a Depth tile towards the pointer, and says where the light is. The two angles and the two
 * light coordinates are written straight onto the element as custom properties rather than kept in
 * React state: a tilt that re-rendered the tile on every mouse move would make a shelf of a hundred
 * covers crawl. The CSS does the rest, and does the easing.
 */
function useTilt(on: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const move = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!on) return;
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // -0.5 to 0.5 from the middle of the tile, either way.
    const x = (e.clientX - box.left) / box.width - 0.5;
    const y = (e.clientY - box.top) / box.height - 0.5;
    // Ten degrees is as far as this can go before the picture starts to look bent.
    el.style.setProperty('--tx', (x * 20).toFixed(2));
    el.style.setProperty('--ty', (y * 20).toFixed(2));
    el.style.setProperty('--mx', `${((x + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty('--my', `${((y + 0.5) * 100).toFixed(1)}%`);
  }, [on]);
  // Letting go returns it to square, and hands the idle swing back its two numbers.
  const leave = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    for (const k of ['--tx', '--ty', '--mx', '--my']) el.style.removeProperty(k);
  }, []);
  useEffect(() => { if (!on) leave(); }, [on, leave]);
  return on ? { ref, onPointerMove: move, onPointerLeave: leave } : { ref };
}

export const Cover = memo(function Cover({ g, showTitle, showBadge, focused, style, onClick, onDoubleClick, onContextMenu }: {
  g: Game; showTitle?: boolean; showBadge?: boolean; focused?: boolean;
  /** Overrides the saved tile style, so a settings preview can show one without changing it. */
  style?: CardStyle;
  onClick?: () => void; onDoubleClick?: () => void; onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const { settings } = useLumen();
  const dl = useDownloadFor(g.id);
  // Landscape tiles look best with the wide artwork; covers stay as the fallback.
  const wideArt = settings?.cardShape === 'landscape';
  const chain = useMemo(() => {
    const covers = coverChain(g);
    if (!wideArt || g.overrides.art?.cover) return covers;
    const steamHeader = g.source === 'steam' && /^\d+$/.test(g.sourceGameId) ? `${STEAM_ASSETS}/${g.sourceGameId}/header.jpg` : undefined;
    return [...new Set([artOf(g).hero, steamHeader, ...covers].filter(Boolean) as string[])];
  }, [g, wideArt]);
  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { setIdx(0); setLoaded(false); }, [chain.join('|')]);
  const src = chain[idx];
  const cardStyle = style ?? settings?.cardStyle ?? 'classic';
  const tilt = useTilt(cardStyle === 'depth');
  return (
    <div
      {...tilt}
      className={`card cs-${cardStyle} ${focused ? 'focused' : ''} ${g.installed ? '' : g.owned ? 'uninstalled' : 'missing'}`}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      role="button"
      tabIndex={-1}
      data-id={g.id}
    >
      <div className="art">
        {cardStyle === 'rgb' && <i className="rgb-ring" aria-hidden />}
        {cardStyle === 'rgb' && <i className="rgb-halo" aria-hidden />}
        {cardStyle === 'dvd' && <Disc art={discArtOf(g, src)} />}
        {cardStyle === 'dvd' && <span className="dvd-spine" aria-hidden>{titleOf(g)}</span>}
        {src ? (
          <>
            {/* title card shows while the cover loads, or if it never does */}
            {!loaded && <FallbackArt g={g} under />}
            <img src={src} alt="" loading="lazy" decoding="async" draggable={false} className={loaded ? 'in' : ''}
              onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setIdx((i) => i + 1); }} />
          </>
        ) : (
          <FallbackArt g={g} />
        )}
        {cardStyle === 'dvd' && <i className="case-gloss" aria-hidden />}
        {showBadge && <SourceBadge source={g.source} />}
        <PadBadge g={g} />
        <DownloadOverlay g={g} />
        {g.overrides.favorite && <span className="fav-dot" title={t('Favorite')}>★</span>}
        {!g.installed && !dl && <span className="missing-tag">{g.owned ? t('Not installed') : t('Not found')}</span>}
      </div>
      {showTitle && <div className="card-title">{titleOf(g)}</div>}
    </div>
  );
});

/** Wide hero image with fallback to a blurred cover, used for detail pages and big-screen backgrounds. */
export function heroOf(g?: Game): string | undefined {
  if (!g) return undefined;
  const a = artOf(g);
  return a.hero || a.cover || g.art.alts?.[0];
}

export const PAD_LABEL = { full: 'Full controller support', partial: 'Partial controller support', none: 'No controller support' } as const;

/** Small gamepad mark for games that play with a controller. Only shown in Big Screen (see CSS). */
export function PadBadge({ g }: { g: Game }) {
  if (g.controller !== 'full' && g.controller !== 'partial') return null;
  return (
    <span className={`pad-badge ${g.controller}`} title={t(PAD_LABEL[g.controller])}>
      <Icon name="gamepad" size={20} />
      {g.controller === 'partial' && <i>½</i>}
    </span>
  );
}

/** The progress bar on a tile while its launcher is downloading or installing the game. */
export function DownloadOverlay({ g }: { g: Game }) {
  const d = useDownloadFor(g.id);
  if (!d) return null;
  return (
    <div className={`dl-overlay${downloadWaiting(d.state) ? ' waiting' : ''}`} title={downloadLabel(d)}>
      <div className="dl-bar"><i style={{ width: `${d.percent ?? 4}%` }} className={d.percent === undefined ? 'wait' : ''} /></div>
      <span className="dl-pct">{downloadShort(d)}</span>
    </div>
  );
}
