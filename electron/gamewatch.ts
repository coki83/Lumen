// Knowing when a game has ended, for games Lumen did not start itself.
//
// A game started through its launcher (steam://, Epic, the Xbox app...) or through a small starter
// program that opens the real game and quits leaves Lumen nothing to wait on, so before 0.2.6 Lumen
// stayed minimized after every such game and you were left looking at whatever window was behind
// it (Coki, 2026-12-11). Every scanned game knows the folder it is installed in, and the game's
// own program runs from inside that folder, so this watches for a program from that folder to
// appear, and then for the last one to go.
//
// It is one PowerShell that sleeps between looks, not a timer in Lumen, and it only exists between
// a game starting and that game ending. Any new launch, or Lumen being brought back by hand, ends it.
import { spawn, type ChildProcess } from 'node:child_process';

let current: ChildProcess | null = null;

/** How long the game has to show up. A launcher that updates the game first can take a while. */
const APPEAR_S = 15 * 60;
/** Seconds between looks. The game is running; nobody needs Lumen to notice within a second. */
const EVERY_S = 4;

const PS = (dir: string) => String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$dir = '${dir.replace(/'/g, "''").replace(/[\\/]+$/, '')}\'
$seen = $false
$waited = 0
while ($true) {
  $p = $null
  foreach ($x in [System.Diagnostics.Process]::GetProcesses()) {
    try { $f = $x.MainModule.FileName } catch { continue }
    if ($f -and $f.StartsWith($dir, [System.StringComparison]::OrdinalIgnoreCase)) { $p = $x; break }
  }
  if ($p) { $seen = $true }
  elseif ($seen) { Write-Output 'ended'; break }
  elseif ($waited -ge ${APPEAR_S}) { Write-Output 'never'; break }
  Start-Sleep -Seconds ${EVERY_S}
  $waited += ${EVERY_S}
}
`;

/** Stops watching, if anything is being watched. */
export function stopWatching(): void {
  const c = current;
  current = null;
  if (c && c.exitCode === null) {
    try { c.kill(); } catch { /* already gone */ }
  }
}

/**
 * Calls `onEnded` once the game installed in `dir` has been seen running and then has no program
 * left running from that folder. Nothing is called if it never starts, or if watching is stopped.
 */
export function watchGameFolder(dir: string | undefined, onEnded: () => void): void {
  stopWatching();
  if (process.platform !== 'win32' || !dir || dir.length < 4) return;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS(dir)], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore']
  });
  current = child;
  let out = '';
  child.stdout?.on('data', (b) => { out += String(b); });
  child.on('error', () => { if (current === child) current = null; });
  child.on('exit', () => {
    if (current !== child) return; // stopped, or replaced by a newer launch
    current = null;
    if (out.includes('ended')) onEnded();
  });
}
