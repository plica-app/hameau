// Replays the proofs of docs/spec/missions-launch-matrix.md (MI-6, PLIC-26) on this machine, against the CLIs
// installed here, and writes their scrubbed output to conformance/traps/evidence/<os>/<proof>.txt.
//
//   node conformance/traps/prove.ts [git|claude|codex|grok|launch|all]
//
// Never with the person's own configuration: each proof has a temporary HOME, CLAUDE_CONFIG_DIR, CODEX_HOME,
// GROK_HOME and git global config. KEEP_TRAPS=1 keeps the temporary folders. Not part of `npm test` or
// `npm run conformance`: it runs the real CLIs, some of which need a login (see each proof).

import { proveClaude } from "./claude.ts";
import { proveCodex } from "./codex.ts";
import { proveGit } from "./git.ts";
import { proveGrok } from "./grok.ts";
import { proveLaunch } from "./launch.ts";
import { proveSessionGit } from "./session-git.ts";
import { proveVisibleLaunch } from "./visible-launch.ts";
import { proveClaudeTty, proveCodexTty } from "./tty.ts";
import type { Report } from "./lib.ts";

const PROOFS: Record<string, () => Report | Promise<Report>> = {
  git: proveGit,
  claude: proveClaude,
  codex: proveCodex,
  grok: proveGrok,
  "claude-tty": proveClaudeTty,
  "codex-tty": proveCodexTty,
  launch: proveLaunch,
  "session-git": proveSessionGit,
  "visible-launch": proveVisibleLaunch,
};

const which = process.argv[2] ?? "all";
const names = which === "all" ? Object.keys(PROOFS) : [which];
let failed = 0;
for (const n of names) {
  const p = PROOFS[n];
  if (!p) {
    console.error(`preuve inconnue : ${n} (connues : ${Object.keys(PROOFS).join(", ")})`);
    process.exit(2);
  }
  const r = await p();
  const file = r.write();
  console.log(`\n→ ${file}${r.failures.length ? ` — ${r.failures.length} échec(s)` : ""}`);
  failed += r.failures.length;
}
process.exit(failed ? 1 : 0);
