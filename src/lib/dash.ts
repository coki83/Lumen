// The smallest DASH player that plays Steam's trailers: one video track, fixed-length segments,
// fetched a little ahead of the playhead through Media Source Extensions.
//
// Steam serves trailers only as DASH and HLS since 2025 (no plain MP4 any more). Electron's
// Chromium plays H.264 in MSE, so all this needs is to read the manifest and feed the segments in
// order. No sound: trailers play silently behind the artwork.

const AHEAD_S = 18;

interface Track { mime: string; init: string; media: (n: number) => string; count: number; segSeconds: number }

function isoSeconds(v: string | null): number {
  const m = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(v ?? '');
  return m ? (Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) : 0;
}

function fill(tpl: string, id: string, n?: number): string {
  return tpl
    .replace(/\$RepresentationID\$/g, id)
    .replace(/\$Number(?:%0(\d+)d)?\$/g, (_m, w) => (n === undefined ? '' : w ? String(n).padStart(Number(w), '0') : String(n)));
}

/** Reads the manifest and picks the video track nearest `height` without going over it. */
export function pickTrack(xml: string, base: string, height: number): Track | null {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const mpd = doc.querySelector('MPD');
  if (!mpd) return null;
  const total = isoSeconds(mpd.getAttribute('mediaPresentationDuration'));
  const set = [...doc.querySelectorAll('AdaptationSet')].find((a) =>
    a.getAttribute('contentType') === 'video' || (a.getAttribute('mimeType') ?? '').startsWith('video/') ||
    [...a.querySelectorAll('Representation')].some((r) => (r.getAttribute('mimeType') ?? '').startsWith('video/')));
  if (!set) return null;
  const reps = [...set.querySelectorAll('Representation')]
    .map((r) => ({ r, h: Number(r.getAttribute('height') ?? set.getAttribute('maxHeight') ?? 0) }))
    .sort((a, b) => a.h - b.h);
  if (!reps.length) return null;
  const rep = [...reps].reverse().find((x) => x.h && x.h <= height) ?? reps[0];
  const r = rep.r;
  const tpl = r.querySelector('SegmentTemplate') ?? set.querySelector(':scope > SegmentTemplate');
  if (!tpl) return null;
  const id = r.getAttribute('id') ?? '';
  const scale = Number(tpl.getAttribute('timescale') ?? 1);
  const start = Number(tpl.getAttribute('startNumber') ?? 1);
  const timeline = [...tpl.querySelectorAll('SegmentTimeline > S')];
  let count: number, segSeconds: number;
  if (timeline.length) {
    count = timeline.reduce((n, s) => n + 1 + Number(s.getAttribute('r') ?? 0), 0);
    segSeconds = Number(timeline[0].getAttribute('d') ?? 0) / scale || 3;
  } else {
    segSeconds = Number(tpl.getAttribute('duration') ?? 0) / scale;
    if (!segSeconds || !total) return null;
    count = Math.ceil(total / segSeconds - 1e-6);
  }
  const mime = `${r.getAttribute('mimeType') ?? set.getAttribute('mimeType') ?? 'video/mp4'}; codecs="${r.getAttribute('codecs') ?? set.getAttribute('codecs') ?? ''}"`;
  const init = tpl.getAttribute('initialization');
  const media = tpl.getAttribute('media');
  if (!init || !media) return null;
  return {
    mime,
    init: new URL(fill(init, id), base).href,
    media: (i) => new URL(fill(media, id, start + i), base).href,
    count,
    segSeconds
  };
}

export function canPlayDash(): boolean {
  return typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('video/mp4; codecs="avc1.640029"');
}

/**
 * Plays the stream at `url` in `video`, muted, over its first `maxSeconds` (looping unless `loop` is false).
 * Segments are only fetched while the playhead is within reach of them, so a paused video
 * (a game in front, the screensaver up) downloads nothing. Returns a stop function.
 */
export function playDash(video: HTMLVideoElement, url: string, opts: { height?: number; maxSeconds?: number; skipSeconds?: number; loop?: boolean; mayPlay?(): boolean; onError?(e: unknown): void } = {}): () => void {
  const stop = new AbortController();
  const ms = new MediaSource();
  const objUrl = URL.createObjectURL(ms);
  video.muted = true;
  video.src = objUrl;

  const appended = (sb: SourceBuffer, data: ArrayBuffer) => new Promise<void>((res, rej) => {
    const done = () => { sb.removeEventListener('updateend', done); sb.removeEventListener('error', bad); res(); };
    const bad = () => { sb.removeEventListener('updateend', done); sb.removeEventListener('error', bad); rej(new Error('append failed')); };
    sb.addEventListener('updateend', done);
    sb.addEventListener('error', bad);
    sb.appendBuffer(data);
  });
  // Waits, without a timer, until the playhead is close enough to want the next segment.
  const nearEnough = (until: number) => new Promise<void>((res) => {
    const check = () => {
      if (stop.signal.aborted || video.currentTime + AHEAD_S >= until) {
        video.removeEventListener('timeupdate', check);
        video.removeEventListener('seeking', check);
        res();
      }
    };
    video.addEventListener('timeupdate', check);
    video.addEventListener('seeking', check);
    stop.signal.addEventListener('abort', check, { once: true });
    check();
  });
  const get = async (u: string) => {
    const r = await fetch(u, { signal: stop.signal });
    if (!r.ok) throw new Error(`video part: HTTP ${r.status}${r.status >= 500 ? ` ${(await r.text().catch(() => '')).slice(0, 80)}` : ''}`);
    return r.arrayBuffer();
  };

  (async () => {
    await new Promise<void>((res) => ms.addEventListener('sourceopen', () => res(), { once: true }));
    const r = await fetch(url, { signal: stop.signal });
    if (!r.ok) throw new Error(`trailer list: HTTP ${r.status}${r.status >= 500 ? ` ${(await r.text().catch(() => '')).slice(0, 80)}` : ''}`);
    const track = pickTrack(await r.text(), url, opts.height ?? 720);
    if (!track) throw new Error('No playable video in the trailer');
    if (!MediaSource.isTypeSupported(track.mime)) throw new Error(`Cannot play ${track.mime}`);
    const sb = ms.addSourceBuffer(track.mime);
    await appended(sb, await get(track.init));
    // Most trailers open on a publisher card; start a few seconds in when the trailer is long enough.
    // The first segment plays as soon as it lands; the rest follow while it plays.
    const skip = track.count * track.segSeconds > 40 ? Math.floor((opts.skipSeconds ?? 0) / track.segSeconds) : 0;
    const last = Math.min(track.count, skip + Math.ceil((opts.maxSeconds ?? 90) / track.segSeconds));
    if (skip) sb.timestampOffset = -skip * track.segSeconds;
    for (let i = skip; i < last; i++) {
      if (stop.signal.aborted) return;
      await nearEnough((i - skip) * track.segSeconds);
      if (stop.signal.aborted) return;
      await appended(sb, await get(track.media(i)));
      if (i === skip && (opts.mayPlay?.() ?? true)) video.play().catch((e) => { if (e?.name !== 'AbortError' && !stop.signal.aborted) opts.onError?.(e); });
    }
    if (!stop.signal.aborted && ms.readyState === 'open') ms.endOfStream();
    video.loop = opts.loop !== false;
  })().catch((e) => {
    if (!stop.signal.aborted) opts.onError?.(e);
  });

  return () => {
    stop.abort();
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objUrl);
  };
}
