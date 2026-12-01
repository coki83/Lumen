import { useEffect, useState } from 'react';
import type { CloudFolder, CloudSaveEntry, DriveAccount, Game, SaveStatus } from '../../shared/types';
import { api, isDesktop } from '../lib/api';
import { t } from '../lib/i18n';
import { timeAgo, titleOf } from '../lib/library';
import { useLumen } from '../lib/store';
import { Icon } from './Icon';
import { Modal, Segmented, Toggle } from './ui';

export const size = (b?: number) => (!b ? '0 KB' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

/**
 * One game's save status, read when the page opens and after each action. Never on a timer: on
 * Google Drive every read is a few web requests.
 */
export function useSaveStatus(g: Game | undefined | null) {
  const { settings } = useLumen();
  const [st, setSt] = useState<SaveStatus | null>(null);
  const [busy, setBusy] = useState('');
  const id = g?.id;
  const reload = async () => {
    if (!id) return;
    try {
      setSt(await api.saveStatus(id));
    } catch {
      setSt(null);
    }
  };
  useEffect(() => {
    setSt(null);
    void reload();
  }, [id, g?.overrides.savePath, g?.overrides.saveKey, settings.cloudSaveTarget, settings.cloudSaveFolder]);
  return { st, setSt, reload, busy, setBusy };
}

/** "from LIVING-ROOM, 3 h ago" */
const fromWhere = (c: NonNullable<SaveStatus['cloud']>, pc: string) => (c.pc === pc ? t('from this PC, {when}', { when: timeAgo(c.at) }) : t('from {pc}, {when}', { pc: c.pc, when: timeAgo(c.at) }));

/** The asking box shown before a restore, and before playing when the cloud has newer saves. */
export function RestoreBox({ g, st, onClose, onDone, playAfter }: { g: Game; st: SaveStatus; onClose(): void; onDone?(): void; playAfter?: boolean }) {
  const { notify, launch } = useLumen();
  const [busy, setBusy] = useState(false);
  const c = st.cloud!;
  const go = async (restore: boolean) => {
    if (restore) {
      setBusy(true);
      const r = await api.saveRestore(g.id);
      setBusy(false);
      if (!r.ok) {
        notify(t("Couldn't restore the saves: {error}", { error: r.error ?? '' }));
        return;
      }
      notify(t('Saves for {game} restored from {where}', { game: titleOf(g), where: st.where ?? t('the cloud') }));
    }
    onDone?.();
    onClose();
    if (playAfter) void launch(g, { skipSaves: true });
  };
  return (
    <Modal
      title={playAfter ? t('Newer saves in the cloud') : t('Restore saves for {game}?', { game: titleOf(g) })}
      onClose={onClose}
      footer={
        <>
          <div className="spacer" />
          <button className="btn" disabled={busy} onClick={() => (playAfter ? go(false) : onClose())}>{playAfter ? t('Play with this PC\'s saves') : t('Cancel')}</button>
          <button className="btn primary" disabled={busy} onClick={() => go(true)}>{busy ? t('Restoring…') : playAfter ? t('Restore, then play') : t('Restore')}</button>
        </>
      }
    >
      <p>
        {t('{where} has saves for {game} {from}.', { where: st.where ?? t('The cloud'), game: titleOf(g), from: fromWhere(c, st.pc) })}{' '}
        {st.localAt ? t('The saves on this PC were last changed {when}.', { when: timeAgo(st.localAt) }) : t('This PC has no saves for it yet.')}
      </p>
      <p className="hint">{t('Restoring puts that copy in place of the saves on this PC. The ones here now are kept by Lumen, and Undo restore on the game page puts them back.')}</p>
    </Modal>
  );
}

/** The Cloud saves part of a game's page in the desktop view. */
export function SavesPanel({ g }: { g: Game }) {
  const { settings, update, notify } = useLumen();
  const { st, setSt, reload, busy, setBusy } = useSaveStatus(g);
  const [guesses, setGuesses] = useState<string[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [others, setOthers] = useState<CloudSaveEntry[] | null>(null);
  const on = !!settings.cloudSaveTarget;

  const find = async () => {
    setBusy('find');
    const list = await api.saveGuess(g.id).catch(() => []);
    setBusy('');
    setGuesses(list);
    if (!list.length) notify(t('No save folder found by name. Choose it yourself: it is often in Documents, Saved Games or AppData.'));
  };
  const choose = async () => {
    const f = await api.pickFolder();
    if (f) await update(g.id, { savePath: f });
  };
  const act = async (kind: 'backup' | 'undo') => {
    setBusy(kind);
    const r = kind === 'backup' ? await api.saveBackup(g.id) : await api.saveUndo(g.id);
    setBusy('');
    if (r.status) setSt(r.status);
    notify(r.ok ? (kind === 'backup' ? t('Saves for {game} backed up to {where}', { game: titleOf(g), where: r.status?.where ?? t('the cloud') }) : t('The saves from before the restore are back')) : r.error ?? '');
  };
  const linkTo = async (e: CloudSaveEntry) => {
    await update(g.id, { saveKey: e.key, savePath: g.overrides.savePath || e.savePath });
    setOthers(null);
  };

  if (!on) {
    return (
      <section className="saves">
        <h4><Icon name="cloud" size={16} /> {t('Cloud saves')}</h4>
        <p className="hint">{t('Cloud saves are off. Turn them on in Settings, Cloud saves, to carry this game\'s saves to another PC.')}</p>
      </section>
    );
  }

  return (
    <section className={`saves ${st?.newerInCloud ? 'newer' : ''}`}>
      <h4><Icon name="cloud" size={16} /> {t('Cloud saves')}</h4>
      <div className="saves-row">
        <span className="lbl">{t('Save folder')}</span>
        {g.overrides.savePath ? (
          <code className="saves-path" title={st?.local}>{g.overrides.savePath}</code>
        ) : (
          <span className="muted">{t('Not set yet')}</span>
        )}
        <div className="spacer" />
        <button className="btn small" disabled={!!busy} onClick={find}><Icon name="search" size={14} /> {busy === 'find' ? t('Looking…') : t('Find it')}</button>
        {isDesktop && <button className="btn small" onClick={choose}><Icon name="folder" size={14} /> {t('Choose')}</button>}
        {st?.localExists && st.local && <button className="btn small ghost" onClick={() => api.openFolder(st.local!)}>{t('Open')}</button>}
      </div>
      {guesses && guesses.length > 0 && (
        <div className="saves-guesses">
          {guesses.map((p) => (
            <button key={p} className={`chip ${p === g.overrides.savePath ? 'on' : ''}`} onClick={async () => { await update(g.id, { savePath: p }); setGuesses(null); }}>{p}</button>
          ))}
        </div>
      )}
      {st?.local && !st.localExists && <p className="hint">{t('That folder is not on this PC yet. Restoring from the cloud makes it.')}</p>}

      <div className="saves-row">
        <span className="lbl">{st?.where === 'Google Drive' ? 'Google Drive' : t('Cloud')}</span>
        {!st ? <span className="muted">{t('Checking…')}</span>
          : st.cloudError ? <span className="error">{st.cloudError}</span>
          : st.cloud ? <span>{fromWhere(st.cloud, st.pc)} · {t('{n} files', { n: st.cloud.files })} · {size(st.cloud.bytes)}{st.newerInCloud && <b className="saves-newer"> · {t('newer than this PC')}</b>}</span>
          : <span className="muted">{t('No copy yet')}</span>}
        <div className="spacer" />
        <button className="btn small primary" disabled={!!busy || !st?.localExists} onClick={() => act('backup')}><Icon name="cloud" size={14} /> {busy === 'backup' ? t('Backing up…') : t('Back up now')}</button>
        <button className="btn small" disabled={!!busy || !st?.cloud} onClick={() => setAsking(true)}><Icon name="download" size={14} /> {t('Restore')}</button>
        {st?.undoAt && <button className="btn small ghost" disabled={!!busy} onClick={() => act('undo')}>{t('Undo restore')}</button>}
        <button className="icon-btn" title={t('Check again')} onClick={() => { setSt(null); void reload(); }}><Icon name="refresh" size={16} /></button>
      </div>
      {st && !st.cloud && !st.cloudError && (
        <p className="hint">
          {settings.cloudSaveAuto !== false ? t('Lumen backs up the saves each time you close a game it started.') : t('Automatic backup is off, so press Back up now after playing.')}{' '}
          {!others ? <button className="link" onClick={async () => setOthers(await api.cloudSaves().catch(() => []))}>{t('Saves made on another PC under a different name?')}</button> : null}
        </p>
      )}
      {others && (
        <div className="saves-guesses">
          {others.length === 0 && <span className="muted">{t('Nothing in the cloud yet.')}</span>}
          {others.map((e) => (
            <button key={e.key} className="chip" onClick={() => linkTo(e)}>{e.title} · {e.pc} · {timeAgo(e.at)}</button>
          ))}
        </div>
      )}
      {asking && st?.cloud && <RestoreBox g={g} st={st} onClose={() => setAsking(false)} onDone={reload} />}
    </section>
  );
}

const GOOGLE_STEPS = [
  'Open console.cloud.google.com and make a project (any name, for example Lumen).',
  'APIs & Services, Library: turn on the Google Drive API.',
  'Google Auth Platform (OAuth consent screen): choose External, fill in a name and your email.',
  'Data access: add the scope .../auth/drive.file. It only reaches files Lumen makes.',
  'Audience: press Publish app. With only drive.file Google needs no review, and sign-ins stop running out after 7 days as they do in Testing.',
  'Clients: Create client, type Desktop app. Copy the client ID and secret into the boxes below.',
  'Use the same ID and secret on every PC, because each client only sees its own files.'
];

/** Settings, Cloud saves. */
export function CloudSavesTab() {
  const { settings: s, saveSettings, library } = useLumen();
  const [folders, setFolders] = useState<CloudFolder[] | null>(null);
  const [acct, setAcct] = useState<DriveAccount | null>(null);
  const [signing, setSigning] = useState(false);
  const [err, setErr] = useState('');
  const [list, setList] = useState<CloudSaveEntry[] | null>(null);
  const [steps, setSteps] = useState(false);
  const target = s.cloudSaveTarget ?? 'off';

  useEffect(() => { api.cloudFolders().then(setFolders).catch(() => setFolders([])); }, []);
  useEffect(() => { api.driveAccount().then(setAcct).catch(() => undefined); }, [s.googleClientId]);
  useEffect(() => { setList(null); }, [target, s.cloudSaveFolder, acct?.signedIn]);

  const signIn = async () => {
    setSigning(true); setErr('');
    const r = await api.driveSignIn();
    setSigning(false);
    if (r.account) setAcct(r.account);
    if (!r.ok) setErr(r.error ?? '');
  };
  const pick = async () => {
    const f = await api.pickFolder();
    if (f) saveSettings({ cloudSaveFolder: f, cloudSaveTarget: 'folder' });
  };

  return (
    <>
      <p className="hint">Keeps a copy of each game's saves in the cloud, so you can carry on from another PC. Set the save folder on a game's page; Lumen can usually find it by name.</p>
      <label className="row"><span className="lbl">Save to</span>
        <Segmented
          value={target}
          onChange={(v) => saveSettings({ cloudSaveTarget: v === 'off' ? undefined : v })}
          options={[{ value: 'off', label: 'Off' }, { value: 'gdrive', label: 'Google Drive' }, { value: 'folder', label: 'A synced folder' }]}
        />
      </label>

      {target === 'gdrive' && (
        <>
          <h4>Google Drive</h4>
          {acct?.signedIn ? (
            <div className="row">
              <span><span className="lbl">Signed in{acct.email ? ` as ${acct.email}` : ''}</span><span className="hint">Saves go to the Lumen saves folder in your My Drive. Lumen cannot see anything else in your Drive.</span></span>
              <button className="btn" onClick={async () => setAcct(await api.driveSignOut())}>Sign out</button>
            </div>
          ) : (
            <>
              <p className="hint">Lumen signs in to your Google account itself and uploads the saves. Google asks every app that does this to have its own key, so there is a one-time setup in Google Cloud, about five minutes. <button className="link" onClick={() => setSteps(!steps)}>{steps ? 'Hide the steps' : 'Show the steps'}</button></p>
              {steps && <ol className="saves-steps">{GOOGLE_STEPS.map((x) => <li key={x}>{x}</li>)}</ol>}
              <label className="field"><span>Client ID</span><input value={s.googleClientId ?? ''} placeholder="1234567890-abc.apps.googleusercontent.com" onChange={(e) => saveSettings({ googleClientId: e.target.value.trim() })} /></label>
              <label className="field"><span>Client secret</span><input type="password" value={s.googleClientSecret ?? ''} placeholder="GOCSPX-…" onChange={(e) => saveSettings({ googleClientSecret: e.target.value.trim() })} /></label>
              <div className="row">
                <span className="hint">Opens Google's sign-in in your web browser. Come back to Lumen when it says you are signed in.</span>
                <button className="btn primary" disabled={!s.googleClientId || signing} onClick={signIn}>{signing ? 'Waiting for the browser…' : 'Sign in to Google Drive'}</button>
              </div>
              {err && <p className="error">{err}</p>}
            </>
          )}
        </>
      )}

      {target === 'folder' && (
        <>
          <h4>Synced folder</h4>
          <p className="hint">A folder that Google Drive for desktop, OneDrive or Dropbox keeps in step. Lumen copies the saves into it and that app uploads them. Pick the same one on every PC.</p>
          <p className="hint warn">On every PC, right-click the Lumen saves folder in File Explorer and choose Available offline (Google Drive: Offline access, Available offline; OneDrive: Always keep on this device). Otherwise the files can be only placeholders until opened. Lumen checks a copy is complete before restoring and changes nothing if it is not.</p>
          <div className="chips">
            {(folders ?? []).map((f) => (
              <button key={f.path} className={`chip ${s.cloudSaveFolder === f.path ? 'on' : ''}`} onClick={() => saveSettings({ cloudSaveFolder: f.path })}>{f.label} · {f.path}</button>
            ))}
            {isDesktop && <button className="chip" onClick={pick}>Choose another folder…</button>}
          </div>
          {folders && folders.length === 0 && <p className="hint">No Google Drive, OneDrive or Dropbox folder found on this PC. Install one of them, or choose any folder.</p>}
          {s.cloudSaveFolder && <p className="hint">Saves go to {s.cloudSaveFolder}\Lumen saves</p>}
        </>
      )}

      {target !== 'off' && (
        <>
          <Toggle label="Back up when a game closes" hint="Only for games Lumen started itself and that have a save folder set. Restoring is never automatic: if another PC has newer saves, Lumen asks before the game starts." checked={s.cloudSaveAuto !== false} onChange={(v) => saveSettings({ cloudSaveAuto: v })} />
          <h4>In the cloud</h4>
          {!list ? (
            <div className="row-btns"><button className="btn small" onClick={async () => setList(await api.cloudSaves().catch(() => []))}><Icon name="cloud" size={14} /> Show what is there</button></div>
          ) : list.length === 0 ? (
            <p className="muted">Nothing yet.</p>
          ) : (
            <div className="saves-list">
              {list.map((e) => {
                const g = library.games.find((x) => x.id === e.gameId);
                return (
                  <div key={e.key} className="row">
                    <span><span className="lbl">{e.title}</span><span className="hint">From {e.pc}, {timeAgo(e.at)}{g ? '' : ' · not in this library: add the game, then open its page'}</span></span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
}
