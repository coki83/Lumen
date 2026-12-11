// Taking out what an old Lumen left behind on the PC.
//
// For one day in November 2026 (build of 2026-11-18) Lumen bundled LibreHardwareMonitor to read
// temperatures, and set it up to start with Windows, elevated, so it had its sensors. The next day
// Coki asked for all of it to go, and the program came out of Lumen, but nothing took it back off
// PCs where it had already been set up. So it kept starting at every log-on, and its window was
// what Coki found on screen when he left a game on 2026-12-11.
//
// This finds it wherever it was set to start from (a scheduled task, a Run entry in the registry,
// a shortcut in the Startup folder, a driver service), stops it, removes those entries, and deletes
// its files where they sit inside a Lumen folder. Coki asked for the program gone, so it is
// removed from starting with Windows wherever it was put; files outside Lumen's own folders are
// left alone, in case they were installed some other way.
//
// It runs once, a few seconds after start-up. The entries were made with administrator rights,
// so if they cannot be removed without them, Windows asks once; that question is never repeated.
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from './util';

const MARK = 'sensor-leftovers.json';

const PS = String.raw`
param([switch]$Fix)
$ErrorActionPreference = 'SilentlyContinue'
$rx = 'LibreHardwareMonitor'
$left = @()

# Running copies
foreach ($p in Get-Process | Where-Object { $_.ProcessName -match $rx }) {
  if ($Fix) { Stop-Process -Id $p.Id -Force }
}
Start-Sleep -Milliseconds 500
foreach ($p in Get-Process | Where-Object { $_.ProcessName -match $rx }) { $left += "process $($p.ProcessName)" }

# Folders it ran from that belong to Lumen
$dirs = @()
foreach ($t in Get-ScheduledTask) {
  $hit = ($t.TaskName -match $rx)
  foreach ($a in $t.Actions) { if ("$($a.Execute) $($a.Arguments)" -match $rx) { $hit = $true; if ($a.Execute) { $dirs += Split-Path -Parent ($a.Execute.Trim('"')) } } }
  if ($hit) {
    if ($Fix) { Unregister-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath -Confirm:$false }
    if (Get-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath) { $left += "task $($t.TaskPath)$($t.TaskName)" }
  }
}
foreach ($k in 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run') {
  $item = Get-ItemProperty -Path $k
  if (-not $item) { continue }
  foreach ($n in $item.PSObject.Properties) {
    if ($n.Name -like 'PS*') { continue }
    if ("$($n.Name) $($n.Value)" -match $rx) {
      if ($Fix) { Remove-ItemProperty -Path $k -Name $n.Name }
      if ((Get-ItemProperty -Path $k).PSObject.Properties.Name -contains $n.Name) { $left += "run $k\$($n.Name)" }
    }
  }
}
foreach ($d in [Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup')) {
  foreach ($f in Get-ChildItem -Path $d -Filter '*.lnk' | Where-Object { $_.Name -match $rx }) {
    if ($Fix) { Remove-Item -LiteralPath $f.FullName -Force }
    if (Test-Path -LiteralPath $f.FullName) { $left += "startup $($f.FullName)" }
  }
}
foreach ($s in Get-CimInstance Win32_Service | Where-Object { "$($_.Name) $($_.PathName)" -match $rx }) {
  if ($Fix) { Stop-Service -Name $s.Name -Force; sc.exe delete $s.Name | Out-Null }
  if (Get-Service -Name $s.Name) { $left += "service $($s.Name)" }
}

# Its files, only where they sit inside a Lumen folder
foreach ($root in $env:LOCALAPPDATA, $env:APPDATA, $env:ProgramData, $env:ProgramFiles, ${'$'}{env:ProgramFiles(x86)}) {
  if (-not $root) { continue }
  foreach ($l in Get-ChildItem -Path $root -Directory | Where-Object { $_.Name -match 'lumen' }) { $dirs += (Get-ChildItem -Path $l.FullName -Recurse -Depth 4 -Filter 'LibreHardwareMonitor*.exe' | ForEach-Object { $_.DirectoryName }) }
}
$progs = Join-Path $env:LOCALAPPDATA 'Programs'
foreach ($l in Get-ChildItem -Path $progs -Directory | Where-Object { $_.Name -match 'lumen' }) { $dirs += (Get-ChildItem -Path $l.FullName -Recurse -Depth 4 -Filter 'LibreHardwareMonitor*.exe' | ForEach-Object { $_.DirectoryName }) }
foreach ($d in $dirs | Where-Object { $_ -and $_ -match 'lumen' } | Sort-Object -Unique) {
  if (-not (Test-Path -LiteralPath $d)) { continue }
  # Never Lumen's own folder, should the monitor ever have sat right beside Lumen.exe
  if (Get-ChildItem -LiteralPath $d -Filter 'Lumen*.exe') { continue }
  if ($Fix) { Remove-Item -LiteralPath $d -Recurse -Force }
  if (Test-Path -LiteralPath $d) { $left += "folder $d" }
}

if ($left.Count) { $left | ForEach-Object { "LEFT $_" } } else { 'CLEAN' }
`;

interface Mark { done: boolean; askedAdmin?: boolean; at: number; left?: string[] }

async function readMark(file: string): Promise<Mark | undefined> {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return undefined; }
}

/** Stops and removes the hardware monitor an old Lumen set up. Does its work once. */
export async function clearSensorLeftovers(userData: string): Promise<void> {
  if (process.platform !== 'win32') return;
  const markFile = path.join(userData, MARK);
  const was = await readMark(markFile);
  if (was?.done || was?.askedAdmin) return;
  const script = path.join(os.tmpdir(), `lumen-leftovers-${process.pid}.ps1`);
  try {
    await fs.writeFile(script, PS, 'utf8');
    const ps = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Fix'];
    let out = await run('powershell.exe', ps, 120000);
    let left = out.split(/\r?\n/).filter((l) => l.startsWith('LEFT ')).map((l) => l.slice(5).trim());
    let askedAdmin = false;
    if (left.length) {
      // Made with administrator rights, so only removable with them. Windows asks once.
      askedAdmin = true;
      await new Promise<void>((resolve) => {
        const args = `-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${script}" -Fix`;
        const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          `Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '${args.replace(/'/g, "''")}'`], { windowsHide: true, stdio: 'ignore' });
        c.on('exit', () => resolve());
        c.on('error', () => resolve());
      });
      out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], 120000);
      left = out.split(/\r?\n/).filter((l) => l.startsWith('LEFT ')).map((l) => l.slice(5).trim());
    }
    const mark: Mark = { done: out.includes('CLEAN'), askedAdmin, at: Date.now(), left };
    await fs.writeFile(markFile, JSON.stringify(mark, null, 2), 'utf8');
  } catch {
    // Tried again next start.
  } finally {
    fs.unlink(script).catch(() => undefined);
  }
}
