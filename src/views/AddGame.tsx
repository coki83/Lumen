// Adding a game, from Home or the toolbar, in the desktop view and in Big Screen. Three ways in:
// install one you already own (a fresh install through its launcher), find games that were
// installed outside Lumen (a scan), or put a program that is already on this PC into the library
// so it can be played from here. Every choice is a button, so a controller can do all of it.
import { useMemo, useState } from 'react';
import type { Game } from '../../shared/types';
import { Modal } from '../components/ui';
import { Icon } from '../components/Icon';
import { SourceBadge } from '../components/Cover';
import { api, isDesktop } from '../lib/api';
import { t } from '../lib/i18n';
import { artOf, genreName, genresOf, goneManual, sortGames, titleOf } from '../lib/library';
import { sourceInfo } from '../lib/sources';
import { useLumen } from '../lib/store';

export type AddStep = 'choose' | 'install' | 'exe' | 'gone';

export function AddGame({ onClose, start = 'choose', onStore }: { onClose(): void; start?: AddStep; onStore?(id: string): void }) {
  const { library, scan, scanning, launch, settings, forget } = useLumen();
  const [step, setStep] = useState<AddStep>(start);
  const [q, setQ] = useState('');
  // Games you own in a launcher account that are not on this PC: what a "fresh install" can be.
  const installable = useMemo(
    () => sortGames(library.games.filter((g) => g.owned && !g.installed && g.install && !g.overrides.hidden), 'title'),
    [library.games]
  );
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (s ? installable.filter((g) => titleOf(g).toLowerCase().includes(s)) : installable).slice(0, 80);
  }, [installable, q]);

  // Games you added by hand whose program has gone from this PC: yours to take out of the library.
  const gone = sortGames(goneManual(library.games), 'title');

  if (step === 'gone') {
    return (
      <Modal title={t('Remove games that are gone')} onClose={onClose} wide footer={<>
        {start !== 'gone' && <button className="btn ghost" onClick={() => setStep('choose')}><Icon name="chevronLeft" size={14} /> {t('Back')}</button>}
        <div className="spacer" />
        {gone.length > 1 && <button className="btn danger" onClick={() => { gone.forEach((g) => forget(g)); }}><Icon name="trash" size={14} /> {t('Remove all {n}', { n: gone.length })}</button>}
        <button className="btn" onClick={onClose}>{t('Close')}</button>
      </>}>
        <p className="hint">{t('You added these yourself, and their program is no longer on this PC. Removing one only takes it out of Lumen; nothing on your PC is touched.')}</p>
        {!gone.length ? (
          <div className="empty small"><p>{t('Every game you added yourself is still on this PC.')}</p></div>
        ) : (
          <div className="install-list">
            {gone.map((g) => (
              <button key={g.id} className="install-row" onClick={() => forget(g)}>
                <span className="thumb">{artOf(g).icon || artOf(g).cover ? <img src={artOf(g).icon || artOf(g).cover} alt="" /> : <Icon name="gamepad" size={18} />}</span>
                <span className="t">{titleOf(g)}<small className="muted">{' · '}{g.launch.target}</small></span>
                <span />
                <span className="btn small danger"><Icon name="trash" size={14} /> {t('Remove')}</span>
              </button>
            ))}
          </div>
        )}
      </Modal>
    );
  }

  if (step === 'exe') return <AddProgram onClose={onClose} onBack={start === 'exe' ? undefined : () => setStep('choose')} />;

  if (step === 'install') {
    return (
      <Modal title={t('Install a game you own')} onClose={onClose} wide footer={<>
        {start !== 'install' && <button className="btn ghost" onClick={() => setStep('choose')}><Icon name="chevronLeft" size={14} /> {t('Back')}</button>}
        <div className="spacer" />
        <button className="btn" onClick={onClose}>{t('Close')}</button>
      </>}>
        <p className="hint">{t('These are in your launcher accounts but not on this PC. Pick one and its launcher installs it; Lumen shows the download and the game is ready to play here when it finishes.')}</p>
        {installable.length > 8 && (
          <label className="field"><span>{t('Find')}</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Type a game')} /></label>
        )}
        {!installable.length ? (
          <div className="empty small">
            <p>{t('Every game Lumen knows you own is already installed. Sign in to more launchers in Settings → Launchers & accounts to see the rest of what you own, or get a new one from a store.')}</p>
            {onStore && <div className="row-btns">
              <button className="btn" onClick={() => { onStore('steam'); onClose(); }}>{t('Steam store')}</button>
              <button className="btn" onClick={() => { onStore('epic'); onClose(); }}>{t('Epic store')}</button>
            </div>}
          </div>
        ) : (
          <div className="install-list">
            {shown.map((g) => <InstallRow key={g.id} g={g} genre={genresOf(g)[0] ? genreName(genresOf(g)[0], settings) : undefined} onInstall={() => { launch(g); onClose(); }} />)}
            {installable.length > shown.length && <p className="muted small">{t('{n} more: type a name to find them.', { n: installable.length - shown.length })}</p>}
          </div>
        )}
      </Modal>
    );
  }

  return (
    <Modal title={t('Add a game')} onClose={onClose}>
      <div className="add-choices">
        <button className="add-choice" onClick={() => setStep('install')}>
          <Icon name="download" size={26} />
          <span><b>{t('Install a game')}</b><small>{installable.length ? t('{n} games you own are not installed yet. Install one fresh through its launcher.', { n: installable.length }) : t('Fresh install of a game you own, through its launcher.')}</small></span>
        </button>
        <button className="add-choice" onClick={() => setStep('exe')}>
          <Icon name="folder" size={26} />
          <span><b>{t('Add a game that is already on this PC')}</b><small>{t('Put any program in your library first, so you can play it from here: itch.io and DRM-free games, emulators, mods.')}</small></span>
        </button>
        {gone.length > 0 && (
          <button className="add-choice" onClick={() => setStep('gone')}>
            <Icon name="trash" size={26} />
            <span><b>{t('Remove games that are gone')}</b><small>{t('{n} games you added yourself are no longer on this PC. Take them out of the library.', { n: gone.length })}</small></span>
          </button>
        )}
        <button className="add-choice" disabled={scanning} onClick={() => { scan(); onClose(); }}>
          <Icon name="refresh" size={26} className={scanning ? 'spin' : ''} />
          <span><b>{scanning ? t('Scanning…') : t('Find games installed in a launcher')}</b><small>{t('Installed something in Steam, Epic, GOG or another launcher? Scan and it appears, sorted into its genre tab.')}</small></span>
        </button>
      </div>
    </Modal>
  );
}

function InstallRow({ g, genre, onInstall }: { g: Game; genre?: string; onInstall(): void }) {
  const a = artOf(g);
  const img = a.icon || a.cover;
  return (
    <button className="install-row" onClick={onInstall}>
      <span className="thumb">{img ? <img src={img} alt="" /> : <Icon name="gamepad" size={18} />}</span>
      <span className="t">{titleOf(g)}{genre && <small className="muted">{' · '}{genre}</small>}</span>
      <span className="muted small"><SourceBadge source={g.source} /> {sourceInfo(g.source).name}</span>
      <span className="btn small primary"><Icon name="download" size={14} /> {t('Install')}</span>
    </button>
  );
}

/** A program that is already on this PC, added to the library by hand. */
function AddProgram({ onClose, onBack }: { onClose(): void; onBack?(): void }) {
  const { notify } = useLumen();
  const [title, setTitle] = useState('');
  const [exe, setExe] = useState('');
  const [args, setArgs] = useState('');
  const browse = async () => {
    const f = await api.pickFile('exe');
    if (!f) return;
    setExe(f);
    if (!title) setTitle(f.split(/[\\/]/).pop()!.replace(/\.(exe|lnk|bat|cmd|url)$/i, '').replace(/[-_.]+/g, ' '));
  };
  const add = async () => {
    await api.addManualGame({ title: title.trim(), exe: exe.trim(), args });
    notify(t('Added {game}. It is in your library and ready to play.', { game: title.trim() }));
    onClose();
  };
  return (
    <Modal
      title={t('Add a game that is already on this PC')}
      onClose={onClose}
      footer={<>
        {onBack && <button className="btn ghost" onClick={onBack}><Icon name="chevronLeft" size={14} /> {t('Back')}</button>}
        <div className="spacer" />
        <button className="btn ghost" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn primary" disabled={!title.trim() || !exe.trim()} onClick={add}>{t('Add to library')}</button>
      </>}
    >
      <p className="hint">{t("For anything the scanners don't find: emulators, itch.io downloads, DRM-free games, mods, or a shortcut. If the game is on Steam too, Lumen finds its genre and puts it in that tab.")}</p>
      <label className="field">
        <span>{t('Program')}</span>
        <div className="inline">
          <input value={exe} onChange={(e) => setExe(e.target.value)} placeholder="C:\Games\MyGame\game.exe" />
          {isDesktop && <button className="btn" onClick={browse}>{t('Browse')}</button>}
        </div>
      </label>
      <label className="field"><span>{t('Name')}</span><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('My game')} /></label>
      <label className="field"><span>{t('Arguments (optional)')}</span><input value={args} onChange={(e) => setArgs(e.target.value)} placeholder="-fullscreen" /></label>
    </Modal>
  );
}
