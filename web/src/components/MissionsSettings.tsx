// Missions in the Bureau (docs/spec/missions.md, "Turning missions on, on the machine"), MI-4:
// per link, the opt-in (with its consent text, confirmed again whenever the wording changes) and the
// allowed folders; for the machine, the emergency switch and the local limits.
//
// Everything here is local: the paths are shown because this page is served by the machine itself.
// The server only ever gets what server/capabilities.ts builds. Texts from the machine or the user are
// rendered as plain text, never as markdown or HTML.

import { useEffect, useState, type FormEvent } from "react";
import { MISSION_PROVIDERS, type Action, type MissionJournalEntry, type MissionProvider, type MissionsState } from "../../../shared/protocol.ts";
import { MISSIONS_CONSENT, MISSIONS_CONSENT_VERSION } from "../../../shared/missions-consent.ts";
import { postAction } from "../lib.ts";
import { lang, t } from "../i18n.ts";

type Toast = (msg: string, kind?: "info" | "error") => void;
type LinkState = MissionsState["links"][number];
type Workspace = LinkState["workspaces"][number];

const TOOL_NAMES: Record<MissionProvider | "francois", string> = { claude: "Claude Code", codex: "Codex", grok: "Grok", francois: "François" };

function useAct(onToast: Toast) {
  const [busy, setBusy] = useState(false);
  const act = async (body: Action, ok?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await postAction(body);
      if (ok) onToast(ok);
      return true;
    } catch (e) {
      onToast((e as Error).message, "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, act };
}

/** The missions of one link, inside its card in "My villages". */
export function LinkMissions({ missions, link, name, onToast }: { missions: MissionsState; link: LinkState; name: string; onToast: Toast }) {
  const { busy, act } = useAct(onToast);
  const [reading, setReading] = useState(false);
  const [journal, setJournal] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const possible = !link.insecure && !missions.halted;

  return (
    <details className="plus missions" open={link.on || link.alert !== null || link.reconfirm === true || undefined}>
      <summary>
        {t("missions.title")} · {link.on ? t("missions.stateOn") : t("missions.stateOff")}
      </summary>
      <p className="setup-note">{t("missions.note")}</p>
      {link.insecure && <p className="setup-error">{t("missions.insecure")}</p>}
      {!link.insecure && !link.supported && <p className="setup-note setup-warn">{t("missions.unsupported")}</p>}
      {link.alert === "ownerChanged" && <p className="setup-error">{t("missions.alertOwner")}</p>}
      {link.alert === "locked" && <p className="setup-error">{t("missions.alertLocked")}</p>}
      {link.reconfirm && <p className="setup-error">{t("missions.reconfirm")}</p>}
      {missions.halted && <p className="setup-error">{t("missions.halted")}</p>}

      {/* After a lockout, the journal of the requests comes before turning missions back on. */}
      {(journal || (reading && link.alert === "locked")) && <MissionsJournal link={link.id} locked={link.alert === "locked"} />}
      <footer>
        <button type="button" className="ghost" onClick={() => setJournal(!journal)}>
          {journal ? t("missions.journalHide") : t("missions.journal")}
        </button>
      </footer>

      {link.on ? (
        <footer>
          <button type="button" className="link danger" disabled={busy} onClick={() => void act({ action: "missions_disable", link: link.id }, t("missions.off", { name }))}>
            {t("missions.stop")}
          </button>
        </footer>
      ) : reading ? (
        // The exact wording the version stands for: what leaves the machine, what a request can do, R1 to R4.
        <div className="missions-consent">
          <pre className="missions-consent-text">{MISSIONS_CONSENT[lang()]}</pre>
          <footer>
            <button
              type="button"
              className="primary"
              disabled={busy || !possible}
              onClick={async () => {
                // The version of the text shown here, not the daemon's: a page older than the daemon is refused.
                if (await act({ action: "missions_enable", link: link.id, consent: MISSIONS_CONSENT_VERSION }, t("missions.on", { name }))) setReading(false);
              }}
            >
              {t("missions.confirm")}
            </button>
            <button type="button" className="ghost" disabled={busy} onClick={() => setReading(false)}>
              {t("common.cancel")}
            </button>
          </footer>
        </div>
      ) : (
        <footer>
          <button type="button" disabled={busy || !possible || !link.supported} onClick={() => setReading(true)}>
            {t("missions.read")}
          </button>
        </footer>
      )}

      {!link.insecure && (
        <>
          <span className="scope-label">{t("missions.workspaces")}</span>
          {!link.workspaces.length && <p className="setup-note">{t("missions.noWorkspace")}</p>}
          {link.workspaces.map((w) =>
            editing === w.id ? (
              <WorkspaceForm
                key={w.id}
                missions={missions}
                initial={w}
                busy={busy}
                onCancel={() => setEditing(null)}
                onSubmit={async (v) => {
                  if (await act({ action: "missions_workspace", link: link.id, workspace: w.id, ...v }, t("missions.saved", { label: v.label || w.label }))) setEditing(null);
                }}
              />
            ) : (
              <div key={w.id} className="missions-workspace">
                <div>
                  <b>{w.label}</b> <span className="muted">· {w.path}</span>
                  <p className="setup-note">
                    {w.prefixes.join(", ")} · {w.providers.map((p) => TOOL_NAMES[p]).join(", ")}
                    {w.francois ? ` · ${TOOL_NAMES.francois}` : ""}
                  </p>
                  {w.unannounced === "scope" && <p className="setup-note setup-warn">{t("missions.unannouncedScope")}</p>}
                  {w.unannounced === "tools" && <p className="setup-note setup-warn">{t("missions.unannouncedTools")}</p>}
                </div>
                <footer>
                  <button type="button" className="ghost" disabled={busy} onClick={() => setEditing(w.id)}>
                    {t("missions.edit")}
                  </button>
                  <button type="button" className="link danger" disabled={busy} onClick={() => void act({ action: "missions_workspace_remove", link: link.id, workspace: w.id }, t("missions.removed"))}>
                    {t("missions.remove")}
                  </button>
                </footer>
              </div>
            ),
          )}
          {adding ? (
            <WorkspaceForm
              missions={missions}
              busy={busy}
              onCancel={() => setAdding(false)}
              onSubmit={async (v) => {
                if (await act({ action: "missions_workspace", link: link.id, ...v }, t("missions.saved", { label: v.label || "Workspace" }))) setAdding(false);
              }}
            />
          ) : (
            link.workspaces.length < 16 && (
              <footer>
                <button type="button" className="ghost" disabled={busy} onClick={() => setAdding(true)}>
                  {t("missions.add")}
                </button>
              </footer>
            )
          )}
        </>
      )}
    </details>
  );
}

/** The local journal of one link (missions.log): codes and validated values only, as plain text. */
function MissionsJournal({ link, locked }: { link: string; locked: boolean }) {
  const [entries, setEntries] = useState<MissionJournalEntry[] | null>(null);
  useEffect(() => {
    let live = true;
    postAction({ action: "missions_journal", link })
      .then((r) => live && setEntries(((r as { entries?: MissionJournalEntry[] }).entries ?? []).slice(0, 200)))
      .catch(() => live && setEntries([]));
    return () => {
      live = false;
    };
  }, [link]);
  if (!entries) return null;
  return (
    <>
      {locked && <p className="setup-note setup-warn">{t("missions.journalLocked")}</p>}
      {!entries.length ? (
        <p className="setup-note">{t("missions.journalEmpty")}</p>
      ) : (
        <ul className="missions-journal">
          {entries.map((e, i) => (
            <li key={i}>
              {new Date(e.at).toLocaleString()} · {e.ticket ?? "—"}
              {e.provider ? ` · ${TOOL_NAMES[e.provider]}` : ""}
              {e.francois ? ` · ${TOOL_NAMES.francois}` : ""} · <b>{e.outcome}</b>
              {e.code ? ` (${e.code})` : ""}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

interface WorkspaceValues {
  path?: string;
  label?: string;
  prefixes: string[];
  providers: MissionProvider[];
  francois: boolean;
}

/** Adds a folder (`initial` absent) or changes one (its folder stays). */
function WorkspaceForm(props: { missions: MissionsState; initial?: Workspace; busy: boolean; onCancel: () => void; onSubmit: (v: WorkspaceValues) => void }) {
  const init = props.initial;
  const [folder, setFolder] = useState("");
  const [label, setLabel] = useState(init?.label ?? "");
  const [prefixes, setPrefixes] = useState(init?.prefixes.join(", ") ?? "");
  const [providers, setProviders] = useState<MissionProvider[]>(init?.providers ?? MISSION_PROVIDERS.filter((p) => props.missions.tools[p].installed).slice(0, 1));
  const [francois, setFrancois] = useState(init?.francois ?? false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.onSubmit({
      ...(init ? {} : { path: folder.trim() }),
      ...(label.trim() ? { label: label.trim() } : {}),
      prefixes: prefixes.split(/[\s,;]+/).filter(Boolean).map((p) => p.toUpperCase()),
      providers,
      francois,
    });
  };
  return (
    <form className="setup-link scope-editor" onSubmit={submit}>
      {!init && (
        <label>
          <span>{t("missions.folder")}</span>
          <input value={folder} required placeholder="~/dev/…" onChange={(e) => setFolder(e.target.value)} disabled={props.busy} spellCheck={false} />
        </label>
      )}
      <label>
        <span>
          {t("missions.label")} <em>{t("common.optional")}</em>
        </span>
        <input value={label} placeholder="Workspace 1" maxLength={40} onChange={(e) => setLabel(e.target.value)} disabled={props.busy} />
      </label>
      <label>
        <span>{t("missions.prefixes")}</span>
        <input value={prefixes} required placeholder="DEMO, OPS" onChange={(e) => setPrefixes(e.target.value)} disabled={props.busy} spellCheck={false} />
      </label>
      <span className="scope-label">{t("missions.tools")}</span>
      {MISSION_PROVIDERS.map((p) => (
        <label key={p} className="setup-check">
          <input
            type="checkbox"
            checked={providers.includes(p)}
            disabled={props.busy}
            onChange={(e) => setProviders(e.target.checked ? MISSION_PROVIDERS.filter((x) => x === p || providers.includes(x)) : providers.filter((x) => x !== p))}
          />
          <span>
            <b>{TOOL_NAMES[p]}</b>
            {!props.missions.tools[p].installed && <small>{t("missions.notInstalled")}</small>}
          </span>
        </label>
      ))}
      <label className="setup-check">
        <input type="checkbox" checked={francois} disabled={props.busy} onChange={(e) => setFrancois(e.target.checked)} />
        <span>
          <b>{t("missions.francois")}</b>
          {!props.missions.tools.francois.installed && <small>{t("missions.notInstalled")}</small>}
        </span>
      </label>
      <footer>
        <button type="submit" className="primary" disabled={props.busy || !providers.length || !prefixes.trim() || (!init && !folder.trim())}>
          {t("common.save")}
        </button>
        <button type="button" className="ghost" onClick={props.onCancel} disabled={props.busy}>
          {t("common.cancel")}
        </button>
      </footer>
    </form>
  );
}

/** The machine's side: the emergency switch, the limits, the tools found. Shown once a link exists. */
export function MissionsMachineSection({ missions, onToast }: { missions: MissionsState; onToast: Toast }) {
  const { busy, act } = useAct(onToast);
  const [limits, setLimits] = useState(missions.limits);
  const found = (Object.keys(TOOL_NAMES) as (keyof typeof TOOL_NAMES)[]).filter((k) => missions.tools[k].installed);
  const field = (k: keyof MissionsState["limits"], label: string, max: number) => (
    <label>
      <span>{label}</span>
      <input type="number" min={1} max={max} step={1} value={limits[k]} disabled={busy} onChange={(e) => setLimits({ ...limits, [k]: Number(e.target.value) })} />
    </label>
  );
  return (
    <section className="missions-machine">
      <h3>{t("missions.machine")}</h3>
      {missions.halted ? (
        <>
          <p className="setup-error">{t("missions.halted")}</p>
          <footer>
            <button type="button" disabled={busy} onClick={() => void act({ action: "missions_halt", halted: false }, t("missions.haltOff"))}>
              {t("missions.release")}
            </button>
          </footer>
        </>
      ) : (
        <>
          <p className="setup-note">{t("missions.haltNote")}</p>
          <footer>
            <button type="button" className="danger" disabled={busy} onClick={() => void act({ action: "missions_halt", halted: true }, t("missions.haltOn"))}>
              {t("missions.halt")}
            </button>
          </footer>
        </>
      )}
      {missions.francoisUntrusted && <p className="setup-error">{t("missions.francoisUntrusted")}</p>}
      <p className="setup-note">
        {found.length ? t("missions.toolsFound", { list: found.map((k) => (missions.tools[k].version ? `${TOOL_NAMES[k]} ${missions.tools[k].version}` : TOOL_NAMES[k])).join(", ") }) : t("missions.toolsNone")}
      </p>
      <form
        className="missions-limits"
        onSubmit={(e) => {
          e.preventDefault();
          void act({ action: "missions_limits", ...limits }, t("missions.limitsSaved"));
        }}
      >
        <span className="scope-label">{t("missions.limits")}</span>
        {field("sessions", t("missions.limitSessions"), 4)}
        {field("cardsPerHour", t("missions.limitCards"), 6)}
        {field("refusals", t("missions.limitRefusals"), 3)}
        <footer>
          <button type="submit" disabled={busy || JSON.stringify(limits) === JSON.stringify(missions.limits)}>
            {t("common.save")}
          </button>
        </footer>
      </form>
    </section>
  );
}
