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
try {
  $mmf = [System.IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting('RTSSSharedMemoryV2', [System.IO.MemoryMappedFiles.MemoryMappedFileRights]::Read)
} catch { Write-Output 'NORTSS'; exit 0 }
try {
  $view = $mmf.CreateViewAccessor(0, 0, [System.IO.MemoryMappedFiles.MemoryMappedFileAccess]::Read)
  $sig = $view.ReadUInt32(0)
  # 'RTSS' little-endian, and the older 'RTSs' signature RTSS still writes
  if ($sig -ne 0x53535452 -and $sig -ne 0x73535452) { Write-Output 'NORTSS'; exit 0 }
  $appEntrySize = $view.ReadUInt32(8)
  $appArrOffset = $view.ReadUInt32(12)
  $appArrSize   = $view.ReadUInt32(16)
  if ($appEntrySize -lt 280 -or $appArrSize -lt 1 -or $appArrSize -gt 256) { Write-Output 'NORTSS'; exit 0 }
  $best = $null
  for ($i = 0; $i -lt $appArrSize; $i++) {
    $b = $appArrOffset + ($i * $appEntrySize)
    $pid = $view.ReadUInt32($b)
    if ($pid -eq 0) { continue }
    $bytes = New-Object byte[] 260
    [void]$view.ReadArray($b + 4, $bytes, 0, 260)
    $name = [System.Text.Encoding]::ASCII.GetString($bytes)
    $zero = $name.IndexOf([char]0)
    if ($zero -ge 0) { $name = $name.Substring(0, $zero) }
    $t0 = $view.ReadUInt32($b + 268)
    $t1 = $view.ReadUInt32($b + 272)
    $frames = $view.ReadUInt32($b + 276)
    if ($t1 -le $t0 -or $frames -le 0) { continue }
    $fps = [double]$frames * 1000.0 / ([double]$t1 - [double]$t0)
    if ($fps -le 0 -or $fps -gt 1000) { continue }
    # The busiest entry is the game: launchers and overlays tick over at nothing.
    if ($null -eq $best -or $fps -gt $best[0]) { $best = @($fps, (Split-Path -Leaf $name)) }
  }
  if ($null -eq $best) { Write-Output 'NOAPP'; exit 0 }
  Write-Output ("FPS|{0:N1}|{1}" -f $best[0], $best[1])
} catch { Write-Output 'NORTSS' } finally { if ($view) { $view.Dispose() }; $mmf.Dispose() }
`;

export type FpsSource = 'rtss' | 'no-rtss' | 'no-app' | 'off-windows';

let fpsCache: { at: number; fps?: number; app?: string; source: FpsSource } = { at: 0, source: 'no-rtss' };
let fpsInFlight: Promise<void> | undefined;
const FPS_FRESH_MS = 1400;

/** Last known frame rate. Reading it costs a PowerShell run, so it is kept for a second or so. */
function readFps(): void {
  if (process.platform !== 'win32') { fpsCache = { at: Date.now(), source: 'off-windows' }; return; }
  if (Date.now() - fpsCache.at < FPS_FRESH_MS || fpsInFlight) return;
  fpsInFlight = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', RTSS_PS], 4000)
    .then((out) => {
      const line = out.trim().split(/\r?\n/).pop() ?? '';
      if (line.startsWith('FPS|')) {
        const [, fps, app] = line.split('|');
        fpsCache = { at: Date.now(), fps: Number(fps.replace(',', '.')), app, source: 'rtss' };
      } else {
        fpsCache = { at: Date.now(), source: line === 'NOAPP' ? 'no-app' : 'no-rtss' };
      }
    })
    .catch(() => { fpsCache = { at: Date.now(), source: 'no-rtss' }; })
    .finally(() => { fpsInFlight = undefined; });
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
