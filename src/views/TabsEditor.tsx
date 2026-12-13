// The tabs games are sorted into: genre tabs Lumen fills by itself from the Steam store's tags,
// and the player's own tabs (collections), which they name and fill. Lives in Settings → Tabs so it
// can be reached from Big Screen too, and the same chips sit on every game's page.
import { useState } from 'react';
import type { Game } from '../../shared/types';
import { GENRES, GENRE_ICON } from '../../shared/genres';
import { Icon } from '../components/Icon';
import { t } from '../lib/i18n';
import { genreName, genresOf, inGenre, toggleCategory, toggleGenre } from '../lib/library';
import { useLumen } from '../lib/store';

export function TabsEditor() {
  const { settings: s, saveSettings: set, library, setCategories, renameCategory } = useLumen();
  const [fresh, setFresh] = useState('');
  const games = library.games.filter((g) => !g.overrides.hidden);
  const known = games.filter((g) => g.genres || g.overrides.genres).length;
  const hidden = s.genresHidden ?? [];
  const on = s.genreTabs !== false;
  const rename = (id: string, name: string) => {
    const names = { ...(s.genreNames ?? {}) };
    if (!name.trim() || name.trim() === t(id)) delete names[id];
    else names[id] = name.trim();
    set({ genreNames: names });
  };
  const addTab = () => {
    const n = fresh.trim();
    if (n && !library.categories.includes(n)) setCategories([...library.categories, n]);
    setFresh('');
  };
  return (
    <>
      <h4>{t('Genre tabs')}</h4>
      <label className="row">
        <span className="lbl">{t('Sort games into genre tabs by themselves')}</span>
        <button type="button" role="switch" aria-checked={on} className={`switch ${on ? 'on' : ''}`} onClick={() => set({ genreTabs: !on })}><i /></button>
      </label>
      <p className="hint">
        {t('Lumen reads what kind of game each one is from the Steam store (racing, shooter, adventure and so on) when it is added or scanned, and puts it in that tab. Games from other launchers are matched to Steam by name. Your own programs that are not on Steam stay out until you place them.')}
        {' '}{t('{n} of {total} games looked up so far.', { n: known, total: games.length })} {t('Click a name to rename the tab.')}
      </p>
      {on && (
        <div className="rows-edit tabs-edit">
          {GENRES.map((id) => {
            const shown = !hidden.includes(id);
            return (
              <div key={id} className={`row-item ${shown ? '' : 'off'}`}>
                <Icon name={GENRE_ICON[id] ?? 'tag'} size={16} />
                <input className="tab-name" defaultValue={s.genreNames?.[id] ?? ''} placeholder={t(id)} aria-label={t('Name for {tab}', { tab: t(id) })}
                  onBlur={(e) => rename(id, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                <span className="muted small">{t('{n} games', { n: inGenre(games, id).length })}</span>
                <div className="spacer" />
                <button type="button" role="switch" aria-checked={shown} title={shown ? t('Shown') : t('Hidden')} className={`switch ${shown ? 'on' : ''}`}
                  onClick={() => set({ genresHidden: shown ? [...hidden, id] : hidden.filter((x) => x !== id) })}><i /></button>
              </div>
            );
          })}
        </div>
      )}

      <h4>{t('Your own tabs')}</h4>
      <p className="hint">{t('Make a tab for anything: Car games, With friends, Backlog. They show in the sidebar, as rows on Home and under Genres in Big Screen.')}</p>
      <div className="rows-edit tabs-edit">
        {library.categories.map((c) => (
          <div key={c} className="row-item">
            <Icon name="tag" size={16} />
            <input className="tab-name" defaultValue={c} aria-label={t('Name for {tab}', { tab: c })}
              onBlur={(e) => { const n = e.target.value.trim(); if (n && n !== c) renameCategory(c, n); else e.target.value = c; }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            <span className="muted small">{t('{n} games', { n: games.filter((g) => g.overrides.categories?.includes(c)).length })}</span>
            <div className="spacer" />
            <button className="icon-btn ghost tiny" title={t('Delete tab {tab}', { tab: c })} onClick={() => setCategories(library.categories.filter((x) => x !== c))}><Icon name="trash" size={14} /></button>
          </div>
        ))}
        <form className="row-item" onSubmit={(e) => { e.preventDefault(); addTab(); }}>
          <Icon name="plus" size={16} />
          <input className="tab-name" value={fresh} onChange={(e) => setFresh(e.target.value)} placeholder={t('New tab name')} />
          <div className="spacer" />
          <button className="btn small" type="submit" disabled={!fresh.trim() || library.categories.includes(fresh.trim())}>{t('Add tab')}</button>
        </form>
      </div>
      <p className="hint">{t('To move a game, open it and tick the tabs it belongs in, or right-click it. In Big Screen, open a game and choose Tabs.')}</p>
    </>
  );
}

/** The tabs a game is in, as chips to tick and untick. Used on the desktop game page. */
export function TabChips({ g }: { g: Game }) {
  const { settings: s, library, update } = useLumen();
  const mine = genresOf(g);
  const genres = s.genreTabs === false ? [] : GENRES.filter((id) => !(s.genresHidden ?? []).includes(id) || mine.includes(id));
  return (
    <div className="chips tab-chips">
      {genres.map((id) => {
        const on = mine.includes(id);
        return (
          <button key={id} className={`chip genre ${on ? 'on' : ''}`} onClick={() => update(g.id, { genres: toggleGenre(g, id) })} title={t('Genre')}>
            {on ? '✓ ' : '+ '}{genreName(id, s)}
          </button>
        );
      })}
      {library.categories.map((c) => {
        const on = g.overrides.categories?.includes(c);
        return (
          <button key={c} className={`chip ${on ? 'on' : ''}`} onClick={() => update(g.id, { categories: toggleCategory(g, c) })}>
            {on ? '✓ ' : '+ '}{c}
          </button>
        );
      })}
    </div>
  );
}
