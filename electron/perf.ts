import os from 'node:os';
import { run } from './util';
import { temps } from './temps';
import type { PerfSample } from '../shared/types';

/**
 * What the performance overlay shows.
 *
 * CPU and memory come from the machine itself, with nothing installed and nothing spawned: Node
 * reads the same counters Windows keeps for Task Manager. Temperatures come from temps.ts, which
 * already knows how far Windows will go.
 *
 * Frames per second is the one that cannot be had that way. Nothing outside a game can count its
 * frames without sitting inside its rendering, which means injecting a library into it, and Lumen
 * does not do that to anyone's games: it risks the game, and anti-cheat is right to mind. What
 * Lumen does instead is read a counter that is already there if the player runs RivaTuner
 * Statistics Server, which is what MSI Afterburner installs and what half the overlays on Windows
 * are built on. That is read-only, out of a block of shared memory RTSS publishes on purpose, and
 * it is never started or installed here. With no RTSS the overlay shows everything else and says
 * plainly that frames need it.
 */

/** CPU time across every core, in milliseconds, for working out the share used since last time. */
function cpuTimes(): { busy: number; total: number } {
  let busy = 0, total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    busy += t.user + t.nice + t.sys + t.irq;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { busy, total };
}

let last = cpuTimes();

function cpuPercent(): number {
  const now = cpuTimes();
  const busy = now.busy - last.busy;
  const total = now.total - last.total;
  last = now;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, (busy / total) * 100));
}

// --- Frames, from RivaTuner Statistics Server if it is running ------------------------------

/**
 * RTSS keeps a file mapping called RTSSSharedMemoryV2 with one entry per application it is
 * watching. Each entry carries a frame count and the two timestamps it was counted between, which
 * is all a frame rate is. The layout below is RTSS's own published one; every field is checked
 * before it is believed, and anything that does not look right gives no reading rather than a
 * wrong one.
 */
const RTSS_PS = String.raw`
$ErrorActionPreference = 'Stop'
# $pid is read-only in PowerShell, and so is $host: nothing here may be called either.
$mmf = $null
foreach ($nm in 'RTSSSharedMemoryV2', 'Global\RTSSSharedMemoryV2') {
  try { $mmf = [System.IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting($nm, [System.IO.MemoryMappedFiles.MemoryMappedFileRights]::Read); break } catch { }
}
if ($null -eq $mmf) { Write-Output 'NORTSS'; exit 0 }
$view = $null
try {
  $view = $mmf.CreateViewAccessor(0, 0, [System.IO.MemoryMappedFiles.MemoryMappedFileAccess]::Read)
  $sig = $view.ReadUInt32(0)
  $ver = $view.ReadUInt32(4)
  # RTSS writes the C literal 'RTSS' as one DWORD, which reads back as 0x52545353, and the older
  # 'RTSs' as 0x52545373. The byte-swapped pair is accepted too, in case a build ever stores it
  # the other way round. Coki's PC reported 0x52545353, which is how this was pinned down.
  if ($sig -ne 0x52545353 -and $sig -ne 0x52545373 -and $sig -ne 0x53535452 -and $sig -ne 0x73535452) {
    Write-Output ("ERR|shared memory signature {0:X8} is not RTSS" -f $sig); exit 0
  }
  $appEntrySize = $view.ReadUInt32(8)
  $appArrOffset = $view.ReadUInt32(12)
  $appArrSize   = $view.ReadUInt32(16)
  if ($appEntrySize -lt 280 -or $appArrSize -lt 1 -or $appArrSize -gt 1024) {
    Write-Output ("ERR|version {0:X8}, entry size {1}, {2} entries: not a layout this knows" -f $ver, $appEntrySize, $appArrSize); exit 0
  }
  $best = $null
  $live = 0
  for ($i = 0; $i -lt $appArrSize; $i++) {
    $b = $appArrOffset + ($i * $appEntrySize)
    $procId = $view.ReadUInt32($b)
    if ($procId -eq 0) { continue }
    $live++
    $bytes = New-Object byte[] 260
    [void]$view.ReadArray($b + 4, $bytes, 0, 260)
    $appName = [System.Text.Encoding]::ASCII.GetString($bytes)
    $zero = $appName.IndexOf([char]0)
    if ($zero -ge 0) { $appName = $appName.Substring(0, $zero) }
    if ($appName) { $appName = $appName.Split('\')[-1] }
    $t0 = $view.ReadUInt32($b + 268)
    $t1 = $view.ReadUInt32($b + 272)
    $frames = $view.ReadUInt32($b + 276)
    if ($t1 -le $t0 -or $frames -le 0) { continue }
    $f = [double]$frames * 1000.0 / ([double]$t1 - [double]$t0)
    if ($f -le 0 -or $f -gt 1000) { continue }
    # The busiest entry is the game: launchers and overlays tick over at nothing.
    if ($null -eq $best -or $f -gt $best[0]) { $best = @($f, $appName) }
  }
  if ($null -eq $best) { Write-Output ("NOAPP|{0}" -f $live); exit 0 }
  Write-Output ("FPS|{0}|{1}" -f ([math]::Round($best[0], 1)), $best[1])
} catch {
  Write-Output ("ERR|" + $_.Exception.Message)
} finally {
  if ($view) { $view.Dispose() }
  if ($mmf) { $mmf.Dispose() }
}
`

export type FpsSource = 'rtss' | 'no-rtss' | 'no-app' | 'off-windows' | 'error';

let fpsCache: { at: number; fps?: number; app?: string; source: FpsSource; note?: string; watching?: number } = { at: 0, source: 'no-rtss' };
let fpsInFlight: Promise<void> | undefined;
const FPS_FRESH_MS = 1400;

/** Works out one line of the helper's output. Kept apart so the check button can use it too. */
function takeFps(out: string) {
  const line = out.trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
  if (line.startsWith('FPS|')) {
    const [, fps, app] = line.split('|');
    return { at: Date.now(), fps: Number(fps.replace(',', '.')), app, source: 'rtss' as FpsSource };
  }
  if (line.startsWith('NOAPP')) {
    return { at: Date.now(), source: 'no-app' as FpsSource, watching: Number(line.split('|')[1] ?? 0) || 0 };
  }
  if (line.startsWith('ERR|')) {
    return { at: Date.now(), source: 'error' as FpsSource, note: line.slice(4).slice(0, 200) };
  }
  return { at: Date.now(), source: 'no-rtss' as FpsSource, note: line && line !== 'NORTSS' ? line.slice(0, 200) : undefined };
}

/** Last known frame rate. Reading it costs a PowerShell run, so it is kept for a second or so. */
function readFps(): void {
  if (process.platform !== 'win32') { fpsCache = { at: Date.now(), source: 'off-windows' }; return; }
  if (Date.now() - fpsCache.at < FPS_FRESH_MS || fpsInFlight) return;
  fpsInFlight = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', RTSS_PS], 4000)
    .then((out) => { fpsCache = takeFps(out); })
    .catch((e) => { fpsCache = { at: Date.now(), source: 'error', note: String(e?.message ?? e).slice(0, 200) }; })
    .finally(() => { fpsInFlight = undefined; });
}

/**
 * What the frames reader sees right now, in words. Settings has a button for this, because the
 * difference between "RTSS is not running", "RTSS is running but is not watching anything" and
 * "it answered something unexpected" is the whole of fixing it.
 */
export async function fpsCheck(): Promise<{ ok: boolean; text: string }> {
  if (process.platform !== 'win32') return { ok: false, text: 'Frames need Windows.' };
  const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', RTSS_PS], 6000).catch((e) => `ERR|${e?.message ?? e}`);
  const r = takeFps(out);
  if (r.source === 'rtss') return { ok: true, text: `${Math.round(r.fps ?? 0)} frames a second from ${r.app ?? 'a program'}, through RivaTuner Statistics Server.` };
  if (r.source === 'no-app') {
    return { ok: false, text: r.watching
      ? `RivaTuner Statistics Server is running and watching ${r.watching} program${r.watching === 1 ? '' : 's'}, but none of them is drawing frames yet. Start a game and check again.`
      : 'RivaTuner Statistics Server is running but is not watching anything yet. Start a game and check again.' };
  }
  if (r.source === 'error') return { ok: false, text: `RivaTuner Statistics Server answered, but reading it failed: ${r.note}` };
  return { ok: false, text: 'No RivaTuner Statistics Server found. It comes with MSI Afterburner, and it has to be running. If it is running as administrator, Windows may be keeping Lumen out of it: start Lumen as administrator too, or set RTSS not to.' };
}

/** One reading of everything the overlay shows. Cheap enough to call every second. */
export function perfSample(wantFps: boolean): PerfSample {
  if (wantFps) readFps();
  const total = os.totalmem();
  const free = os.freemem();
  const list = cache;
  const hottest = (kind: string) => {
    const hits = list.filter((t) => t.kind === kind);
    return hits.length ? Math.max(...hits.map((t) => t.celsius)) : undefined;
  };
  return {
    at: Date.now(),
    cpu: Math.round(cpuPercent() * 10) / 10,
    ramUsed: total - free,
    ramTotal: total,
    cpuTemp: hottest('cpu'),
    gpuTemp: hottest('gpu'),
    fps: wantFps ? fpsCache.fps : undefined,
    fpsApp: wantFps ? fpsCache.app : undefined,
    fpsSource: wantFps ? fpsCache.source : undefined
  };
}

/** Temperatures are read on their own clock, since they move slowly and cost a PowerShell run. */
let cache: Awaited<ReturnType<typeof temps>> = [];
let tempTimer: NodeJS.Timeout | null = null;

export function startPerf() {
  if (tempTimer) return;
  const pull = () => { temps().then((l) => { cache = l; }).catch(() => undefined); };
  pull();
  tempTimer = setInterval(pull, 8000);
}

export function stopPerf() {
  if (tempTimer) clearInterval(tempTimer);
  tempTimer = null;
  cache = [];
}
