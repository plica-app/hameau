// `npm run uninstall`: everything Hameau put on the machine, listed first, removed only once
// confirmed (a question on a terminal, `--yes` otherwise). `--dry-run` lists and touches nothing.
//
// What it removes, in this order (the service first: a running daemon would recreate its files):
// the launchd agents or the Windows scheduled task, Hameau's hooks in ~/.claude/settings.json and in
// the other configuration folders they were installed in (the other hooks stay), the backups it made of
// those files, the `hameau` link in ~/.local/bin (only if it points to our copy;
// under Windows, the two files that take its place),
// the data folder (HAMEAU_HOME) and the files placed outside it by their own variable, the uploads,
// the dev folder, the logs. Never the checkout itself, never herdr, never ~/.claude/projects.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { namedDirs } from "./claude-dirs.ts";
import { hameauHome, paths } from "./paths.ts";
import { WINDOWS } from "./private.ts";
import { COMMAND, SETTINGS_FILE, backupsOf, followsDefault, hooksInstalled, settingsOf, uninstallHooks } from "./sources/install.ts";
import { windowsLinks } from "./sources/windows-install.ts";
import { installedTask, logsToRemove, removeService } from "./windows-service.ts";

export type Step =
  | { kind: "service"; label: string; plists: string[]; script: string }
  | { kind: "task"; label: string }
  | { kind: "hooks"; label: string; file: string }
  | { kind: "remove"; label: string; path: string };

const LABELS = ["local.hameau", "local.herdr.server"];

/** What an uninstall would do here, from what exists now. */
export function uninstallPlan(root: string): Step[] {
  const home = os.homedir();
  const steps: Step[] = [];
  const exists = (p: string) => !!fs.lstatSync(p, { throwIfNoEntry: false });

  const plists = LABELS.map((l) => path.join(home, "Library", "LaunchAgents", `${l}.plist`)).filter(exists);
  if (plists.length) steps.push({ kind: "service", label: `services launchd (${plists.map((p) => path.basename(p, ".plist")).join(", ")}) ; le serveur herdr déjà lancé continue`, plists, script: path.join(root, "scripts", "service.sh") });

  if (WINDOWS) {
    const name = installedTask();
    if (name) steps.push({ kind: "task", label: `service Hameau (tâche planifiée ${name}) et ses journaux` });
  }

  for (const file of new Set([SETTINGS_FILE, ...namedDirs().map(settingsOf)])) {
    if (hooksInstalled(file) && !followsDefault(file)) steps.push({ kind: "hooks", label: `hooks Hameau dans ${file} (les autres hooks restent)`, file });
    for (const f of backupsOf(file)) steps.push({ kind: "remove", label: "sauvegarde de settings.json faite à l'installation des hooks", path: f });
  }

  // Only our link: someone else's `hameau` in ~/.local/bin is left alone.
  const link = path.join(home, ".local", "bin", "hameau");
  const st = fs.lstatSync(link, { throwIfNoEntry: false });
  if (st?.isSymbolicLink() && path.resolve(path.dirname(link), fs.readlinkSync(link)) === COMMAND) steps.push({ kind: "remove", label: "lien de la commande hameau", path: link });
  if (WINDOWS) for (const f of windowsLinks(COMMAND)) steps.push({ kind: "remove", label: "renvoi vers la commande hameau", path: f });

  const data = hameauHome();
  const removed = new Set<string>();
  const add = (p: string, label: string) => {
    if (removed.has(p) || !exists(p)) return;
    // Already inside a folder being removed.
    if ([...removed].some((r) => p.startsWith(r + path.sep))) return;
    removed.add(p);
    steps.push({ kind: "remove", label, path: p });
  };
  add(data, "dossier de données (jeton, liaisons aux villages, prénoms, déclarations, copies du hook et de la commande)");
  for (const f of [paths.token(), paths.socket(), paths.config(), paths.cloud(), paths.roster(), paths.declarations(), paths.account(), paths.costsSent(), paths.missions()]) add(f, "fichier de Hameau placé hors du dossier de données");
  add(paths.uploads(), "pièces jointes");
  const cacheDir = path.join(home, ".cache", "hameau");
  if (paths.uploads() === path.join(cacheDir, "uploads")) add(cacheDir, "cache de Hameau");
  add(path.join(home, ".config", "hameau-dev"), "dossier de données du mode dev");
  add(path.join(home, "Library", "Logs", "hameau"), "journaux du service");
  if (WINDOWS) {
    const logs = logsToRemove();
    if (logs) add(logs, "journaux du service");
  }
  return steps;
}

export function describe(steps: Step[]): string {
  if (!steps.length) return "Rien à retirer : Hameau n'a rien laissé ici.";
  return steps.map((s) => `  - ${s.kind === "remove" ? `${s.path}\n      ${s.label}` : s.label}`).join("\n");
}

/** Does it. Each step on its own: one that fails is reported, the others still run. */
export function runUninstall(steps: Step[], log: (m: string) => void = console.log): number {
  let failed = 0;
  for (const s of steps) {
    try {
      if (s.kind === "service") execFileSync("zsh", [s.script, "uninstall"], { stdio: "inherit" });
      else if (s.kind === "task") removeService();
      else if (s.kind === "hooks") uninstallHooks(s.file);
      // Windows refuses to remove a file while another process has it open: tried again for a moment.
      else fs.rmSync(s.path, { recursive: true, force: true, maxRetries: WINDOWS ? 5 : 0 });
      log(`retiré : ${s.kind === "remove" ? s.path : s.label}`);
    } catch (e) {
      failed++;
      log(`échec : ${s.kind === "remove" ? s.path : s.label} (${(e as Error).message})`);
    }
  }
  return failed;
}
