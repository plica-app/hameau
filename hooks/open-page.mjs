// Opens the Bureau in the browser under Windows, for the `hameau` command and `npm run open`.
//
// Like Jupyter, and as hooks/hameau does on macOS and Linux: the browser gets the path of a private
// page that redirects to the interface with the one-time code. The code never appears on a command
// line, where another program could read it while the browser starts.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Hands a file to the program Windows opens it with. The path goes through the environment: nothing to quote. */
function launch(file) {
  // From the system folder, never from the PATH.
  const exe = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const r = spawnSync(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; [void][Diagnostics.Process]::Start($env:HAMEAU_PAGE)"], {
    env: { ...process.env, HAMEAU_PAGE: file },
    stdio: "ignore",
    windowsHide: true,
    timeout: 20_000,
  });
  return r.status === 0;
}

/** Removes the page a minute later (its code is dead by then), without keeping this process. */
function forgetLater(dir) {
  spawn(process.execPath, ["-e", "setTimeout(() => require('fs').rmSync(process.argv[1], { recursive: true, force: true }), 60000)", dir], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  }).unref();
}

/**
 * Opens `address` (already checked by the caller) through a page written under `dir`. `dir` must be
 * the folder of the address file: the daemon keeps it closed to other accounts, which nothing says of
 * the temporary folder. Returns the page, and whether something opened it.
 */
export function openPage(address, dir, { open = launch, forget = forgetLater } = {}) {
  const own = fs.mkdtempSync(path.join(dir, "open-"));
  const page = path.join(own, "ouvrir-hameau.html");
  const href = JSON.stringify(address).replace(/</g, "\\u003c");
  fs.writeFileSync(
    page,
    `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Hameau</title>` +
      `<script>location.replace(${href})</script><p>Ouverture de Hameau…</p>\n`,
    { flag: "wx" },
  );
  forget(own);
  return { page, opened: open(page) };
}
