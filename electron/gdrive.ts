/**
 * Google Drive, signed in from Lumen itself, for cloud saves.
 *
 * Sign-in happens in the player's own web browser, never in a Lumen window: Google refuses
 * sign-ins inside embedded windows. Lumen listens on 127.0.0.1 for the one answer Google sends
 * back, with PKCE so the code is useless to anyone else who sees it.
 *
 * The scope is drive.file: Lumen sees only the files it made itself, never the rest of the Drive.
 * Google counts that as non-sensitive, so the app needs no review from Google.
 *
 * The OAuth client (id and secret) is the player's own, made in Google Cloud and pasted into
 * Settings, so nothing that signs in sits in the public repository. Both PCs must use the same
 * client, because drive.file hands each client only its own files.
 *
 * The refresh token is encrypted with Windows' per-user key (Electron safeStorage), as the
 * launcher accounts are.
 */
import { app, safeStorage, shell } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { DriveAccount } from '../shared/types';
import * as store from './store';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
/** Uploads and downloads of a big save can outlast the usual 30 s deadline every fetch gets. */
const LONG = 10 * 60 * 1000;

interface Tokens {
  refresh: string;
  access?: string;
  until?: number;
  email?: string;
  name?: string;
  /** The client the token belongs to. A different one pasted in later needs a new sign-in. */
  client: string;
}

const tokenFile = () => path.join(app.getPath('userData'), 'gdrive.bin');
let cached: Tokens | null | undefined;

async function load(): Promise<Tokens | null> {
  if (cached !== undefined) return cached;
  try {
    const buf = await fs.readFile(tokenFile());
    const text = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
    cached = JSON.parse(text) as Tokens;
  } catch {
    cached = null;
  }
  return cached;
}

async function keep(t: Tokens | null) {
  cached = t;
  if (!t) {
    await fs.rm(tokenFile(), { force: true });
    return;
  }
  const text = JSON.stringify(t);
  await fs.mkdir(path.dirname(tokenFile()), { recursive: true });
  await fs.writeFile(tokenFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text));
}

async function client(): Promise<{ id: string; secret: string } | undefined> {
  const s = await store.getSettings();
  const id = (s.googleClientId ?? '').trim();
  return id ? { id, secret: (s.googleClientSecret ?? '').trim() } : undefined;
}

export async function driveAccount(): Promise<DriveAccount> {
  const c = await client();
  const t = await load();
  const signedIn = !!t && !!c && t.client === c.id;
  return { configured: !!c, signedIn, email: signedIn ? t!.email : undefined, name: signedIn ? t!.name : undefined };
}

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

let signing: Promise<DriveAccount> | undefined;

export function driveSignIn(): Promise<DriveAccount> {
  // A second press while the browser is still open waits for the first sign-in instead of
  // opening another tab and another listener.
  signing ??= doSignIn().finally(() => (signing = undefined));
  return signing;
}

async function doSignIn(): Promise<DriveAccount> {
  const c = await client();
  if (!c) throw new Error('Paste your Google client ID in Settings, Cloud saves first.');
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const state = b64url(randomBytes(16));

  const server = http.createServer();
  await new Promise<void>((ok, bad) => {
    server.once('error', bad);
    server.listen(0, '127.0.0.1', () => ok());
  });
  const port = (server.address() as import('node:net').AddressInfo).port;
  const redirect = `http://127.0.0.1:${port}`;

  try {
    const code = await new Promise<string>((ok, bad) => {
      const timer = setTimeout(() => bad(new Error('Sign-in took too long. Press Sign in again.')), 5 * 60 * 1000);
      server.on('request', (req, res) => {
        const u = new URL(req.url ?? '/', redirect);
        const got = u.searchParams.get('code');
        const err = u.searchParams.get('error');
        if (!got && !err) {
          res.writeHead(404).end();
          return;
        }
        const good = !!got && u.searchParams.get('state') === state;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><meta charset="utf-8"><title>Lumen</title><body style="font:16px system-ui;background:#111;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><p>${
            good ? 'Lumen is signed in to Google Drive. You can close this tab.' : 'Google did not sign Lumen in. You can close this tab and try again.'
          }</p></body>`
        );
        clearTimeout(timer);
        if (good) ok(got!);
        else bad(new Error(err === 'access_denied' ? 'Google sign-in was cancelled.' : `Google said: ${err ?? 'wrong answer'}`));
      });
      const q = new URLSearchParams({
        client_id: c.id,
        redirect_uri: redirect,
        response_type: 'code',
        scope: SCOPE,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
        state
      });
      shell.openExternal(`https://accounts.google.com/o/oauth2/v2/auth?${q}`).catch(bad);
    });

    const tok = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, client_id: c.id, client_secret: c.secret });
    if (!tok.refresh_token) throw new Error('Google gave no lasting sign-in. Remove Lumen from your Google account\'s third-party access and sign in again.');
    const t: Tokens = { refresh: tok.refresh_token, access: tok.access_token, until: Date.now() + (tok.expires_in - 60) * 1000, client: c.id };
    try {
      const me: any = await (await fetch(`${API}/about?fields=user(emailAddress,displayName)`, { headers: { Authorization: `Bearer ${t.access}` } })).json();
      t.email = me?.user?.emailAddress;
      t.name = me?.user?.displayName;
    } catch {
      // The account's name is only for show.
    }
    await keep(t);
    return driveAccount();
  } finally {
    server.close();
  }
}

export async function driveSignOut(): Promise<DriveAccount> {
  const t = await load();
  if (t) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.refresh)}`, { method: 'POST' }).catch(() => undefined);
  await keep(null);
  root = undefined;
  return driveAccount();
}

async function tokenCall(body: Record<string, string>): Promise<any> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.fromEntries(Object.entries(body).filter(([, v]) => v !== '')))
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j?.error === 'invalid_grant') {
      await keep(null);
      throw new Error('Google has signed Lumen out. Sign in to Google Drive again in Settings, Cloud saves.');
    }
    if (j?.error === 'invalid_client') throw new Error('Google does not know that client ID and secret. Check them in Settings, Cloud saves.');
    throw new Error(j?.error_description ?? `Google sign-in failed (${r.status})`);
  }
  return j;
}

async function access(): Promise<string> {
  const c = await client();
  const t = await load();
  if (!c || !t || t.client !== c.id) throw new Error('Sign in to Google Drive in Settings, Cloud saves first.');
  if (t.access && (t.until ?? 0) > Date.now()) return t.access;
  const tok = await tokenCall({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: c.id, client_secret: c.secret });
  t.access = tok.access_token;
  t.until = Date.now() + (tok.expires_in - 60) * 1000;
  if (tok.refresh_token) t.refresh = tok.refresh_token;
  await keep(t);
  return t.access!;
}

async function call(url: string, init: RequestInit = {}, long = false): Promise<Response> {
  const go = async () =>
    fetch(url, { ...init, headers: { ...(init.headers as any), Authorization: `Bearer ${await access()}` }, signal: AbortSignal.timeout(long ? LONG : 30000) });
  let r = await go();
  if (r.status === 401) {
    const t = await load();
    if (t) {
      t.until = 0;
      r = await go();
    }
  }
  if (!r.ok) {
    const j: any = await r.json().catch(() => ({}));
    const msg = j?.error?.message ?? `Google Drive answered ${r.status}`;
    if (r.status === 403 && /quota|storage/i.test(msg)) throw new Error('Your Google Drive is full.');
    throw new Error(msg);
  }
  return r;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
}

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export async function children(parent: string, name?: string): Promise<DriveFile[]> {
  const q = [`${quote(parent)} in parents`, 'trashed = false', name ? `name = ${quote(name)}` : ''].filter(Boolean).join(' and ');
  const out: DriveFile[] = [];
  let page = '';
  do {
    const r: any = await (await call(`${API}/files?${new URLSearchParams({ q, fields: 'nextPageToken,files(id,name,mimeType)', pageSize: '1000', spaces: 'drive', ...(page ? { pageToken: page } : {}) })}`)).json();
    out.push(...(r.files ?? []));
    page = r.nextPageToken ?? '';
  } while (page);
  return out;
}

export async function findOne(parent: string, name: string, folder?: boolean): Promise<DriveFile | undefined> {
  return (await children(parent, name)).find((f) => (folder === undefined ? true : (f.mimeType === FOLDER) === folder));
}

export async function folder(parent: string, name: string, create: boolean): Promise<string | undefined> {
  const hit = await findOne(parent, name, true);
  if (hit || !create) return hit?.id;
  const r: any = await (await call(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }) })).json();
  return r.id;
}

let root: string | undefined;
/** The "Lumen saves" folder at the top of My Drive. */
export async function savesRoot(create: boolean): Promise<string | undefined> {
  if (root) return root;
  root = await folder('root', 'Lumen saves', create);
  return root;
}

/** Writes a file, new or in place of the one with that id. Resumable, so size is no problem. */
export async function upload(parent: string, name: string, mime: string, data: Buffer, replaceId?: string): Promise<string> {
  const start = await call(
    replaceId ? `${UPLOAD}/files/${replaceId}?uploadType=resumable&fields=id` : `${UPLOAD}/files?uploadType=resumable&fields=id`,
    {
      method: replaceId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(data.length) },
      body: JSON.stringify(replaceId ? {} : { name, parents: [parent] })
    }
  );
  const where = start.headers.get('location');
  if (!where) throw new Error('Google Drive did not take the upload.');
  const r = await fetch(where, { method: 'PUT', headers: { 'Content-Type': mime }, body: new Uint8Array(data), signal: AbortSignal.timeout(LONG) });
  if (!r.ok) throw new Error(`Google Drive stopped the upload (${r.status}).`);
  const j: any = await r.json().catch(() => ({}));
  return j.id ?? replaceId;
}

export async function download(id: string): Promise<Buffer> {
  return Buffer.from(await (await call(`${API}/files/${id}?alt=media`, {}, true)).arrayBuffer());
}

export async function rename(id: string, name: string): Promise<void> {
  await call(`${API}/files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
}

export async function remove(id: string): Promise<void> {
  await call(`${API}/files/${id}`, { method: 'DELETE' }).catch(() => undefined);
}
