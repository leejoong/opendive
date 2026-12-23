/** Which apps are installed, and how to start one. */

import { execFile, spawn } from 'node:child_process';

export interface InstalledApp {
  /** As the Start menu writes it, in the language of Windows. */
  name: string;
  /** What Windows calls it. Works for classic programs and for Store apps alike. */
  id: string;
}

/** The Start menu's own list. Asking PowerShell takes a second or two, so callers keep the answer. */
export function installedApps(): Promise<InstalledApp[]> {
  const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress';
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, maxBuffer: 4_000_000, timeout: 20_000 }, (error, text) => {
      if (error) { resolve([]); return; }
      try {
        const found = JSON.parse(text) as { Name: string; AppID: string } | Array<{ Name: string; AppID: string }>;
        resolve([found].flat().map(({ Name, AppID }) => ({ name: Name, id: AppID })));
      } catch {
        resolve([]);
      }
    });
  });
}

/** Through Explorer, as if it had been clicked in the Start menu. Never with more rights than that. */
export function startApp({ id }: InstalledApp): void {
  spawn('explorer.exe', [`shell:AppsFolder\\${id}`], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
}
