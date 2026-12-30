import { useEffect, useState, type FormEvent } from "react";
import { suggestFolders, tildePath, type Scope } from "../../../shared/scope.ts";
import type { HameauState } from "../../../shared/protocol.ts";
import { postAction } from "../lib.ts";
import { isSafeVerificationUrl } from "../urls.ts";
import { HERDR_COMMAND } from "../host.ts";
import { logout, logoutEverywhere } from "../auth.ts";
import { LANGS, setLang, t, tCode, useLang } from "../i18n.ts";
import { LinkMissions, MissionsMachineSection } from "./MissionsSettings.tsx";

const NAME_KEY = "hameau:building-name";

interface Props {
  state: HameauState;
  onClose: () => void;
  onToast: (msg: string, kind?: "info" | "error") => void;
}

function ago(at: number | null): string {
  if (!at) return t("setup.agoNone");
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return t("setup.agoS", { n: s });
  const m = Math.round(s / 60);
  return m < 60 ? t("setup.agoMin", { n: m }) : t("setup.agoH", { n: Math.round(m / 60) });
}

/** One line for the folders a village sees: "~/dev/acme, ~/dev/kpis (sauf ~/dev/acme/rh)". */
function describeScope(scope: Scope): string {
  if (!scope.include.length) return t("scope.descNone");
  const inc = scope.include.includes("~") ? t("scope.descHome") : scope.include.join(", ");
  return scope.exclude.length ? t("scope.descExcept", { inc, exc: scope.exclude.join(", ") }) : inc;
}

/** Hooks and village, from the Bureau (and so from the desktop app): no terminal needed. */
export function SetupPanel({ state, onClose, onToast }: Props) {
  useLang();
  const hooks = state.hooks;
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) onToast(ok);
    } catch (e) {
      onToast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet setup-panel" role="dialog" aria-labelledby="setup-title">
      <div className="setup-head">
        <h2 id="setup-title">{t("setup.title")}</h2>
        <button type="button" className="ghost icon" onClick={onClose} aria-label={t("common.close")} title={t("common.close")}>
          ✕
        </button>
      </div>

      {/* herdr in one line: the banner may be hidden, the state and the command stay findable here. */}
      <section className="setup-host">
        {state.connected ? (
          <p className="setup-state">
            <span className="puce ok">{t("setup.herdrUp")}</span>
            {state.host?.version && <span className="setup-note">{state.host.version}</span>}
          </p>
        ) : (
          <p className="setup-state">
            <span className="puce attention">{t("setup.herdrDown")}</span>
            <span className="setup-note">
              {t("setup.herdrHow")} <code>{HERDR_COMMAND}</code>
            </span>
          </p>
        )}
      </section>

      <LangSection />

      {(state.account?.login || state.account?.label) && <AccountSection state={state} />}

      <section>
        <h3>{t("setup.hooks")}</h3>
        {hooks.installed ? (
          <>
            <p className="setup-state">
              <span className={hooks.outdated ? "puce attention" : "puce ok"}>{t("setup.installed")}</span>
              <span className="setup-note">{ago(hooks.lastEventAt)}</span>
            </p>
            <p className="setup-note">{t("setup.hooksNote")}</p>
            {hooks.outdated && <p className="setup-error">{t("setup.hooksOutdated")}</p>}
            <footer>
              {hooks.outdated && (
                <button type="button" className="primary" disabled={busy} onClick={() => void run(() => postAction({ action: "hooks", install: true }), t("setup.hooksInstalled"))}>
                  {t("setup.install")}
                </button>
              )}
              <button type="button" className="link danger" disabled={busy} onClick={() => void run(() => postAction({ action: "hooks", install: false }), t("setup.hooksRemoved"))}>
                {t("setup.remove")}
              </button>
            </footer>
          </>
        ) : (
          <>
            <p className="setup-state">
              <span className="puce">{t("setup.notInstalled")}</span>
            </p>
            <p className="setup-note">
              {t("setup.hooksIntro1")} <code>~/.claude/settings.json</code>
              {t("setup.hooksIntro2")}
            </p>
            <footer>
              <button type="button" className="primary" disabled={busy} onClick={() => void run(() => postAction({ action: "hooks", install: true }), t("setup.hooksInstalled"))}>
                {t("setup.install")}
              </button>
            </footer>
          </>
        )}
      </section>

      {/* One primary button per screen: linking a village is the main action only once the hooks are in. */}
      <VillageSection state={state} onToast={onToast} primary={hooks.installed && !hooks.outdated} />

      {/* The emergency switch stays in sight as soon as a link exists, or while it is on. */}
      {state.missions && (state.village.links.length > 0 || state.missions.halted) && <MissionsMachineSection missions={state.missions} onToast={onToast} />}

      <section>
        <h3>{t("setup.security")}</h3>
        <p className="setup-note">{t("setup.securityNote")}</p>
        <footer>
          <button type="button" disabled={busy} onClick={() => logout()}>
            {t("setup.logout")}
          </button>
          <button type="button" className="ghost" disabled={busy} onClick={() => void logoutEverywhere(() => postAction({ action: "rotate_token" })).catch((e) => onToast((e as Error).message, "error"))}>
            {t("setup.logoutAll")}
          </button>
        </footer>
      </section>

      <StyleSection brand={state.brand} brandDefault={state.brandDefault} onToast={onToast} />
    </div>
  );
}

/** The villages this machine publishes to: one line each, plus linking a new one. */
function VillageSection({ state, onToast, primary }: { state: HameauState; onToast: Props["onToast"]; primary: boolean }) {
  const v = state.village;
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const suggestions = suggestFolders(
    state.agents.map((a) => a.cwd),
    state.home,
  );

  const act = async (body: Parameters<typeof postAction>[0], ok?: string) => {
    setBusy(true);
    try {
      const res = (await postAction(body)) as { result?: { uri?: string } };
      if (ok) onToast(ok);
      return res;
    } catch (e) {
      onToast((e as Error).message, "error");
      return null;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h3>{t("setup.villages")}</h3>
      <p className="setup-note">
        {t("setup.villagesNote")}
      </p>

      {v.links.map((l) =>
        editing === l.id ? (
          <ScopeEditor
            key={l.id}
            initial={l.scope}
            home={state.home}
            suggestions={suggestions}
            busy={busy}
            submitLabel={t("common.save")}
            onCancel={() => setEditing(null)}
            onSubmit={async (scope) => {
              if (await act({ action: "village_scope", link: l.id, scope }, t("setup.scopeSaved", { name: l.name, scope: describeScope(scope) }))) setEditing(null);
            }}
          />
        ) : (
          <div key={l.id} className="setup-link">
            <div>
              <span className="setup-link-name">{l.name}</span> <span className="muted">· {new URL(l.url).host}</span>
              <p className="setup-note">
                {describeScope(l.scope)} · {t("setup.published", { n: l.published })} ·{" "}
                <a href={`${l.url}/village`} target="_blank" rel="noreferrer">
                  {t("setup.see")}
                </a>
              </p>
            </div>
            {l.refused !== null && <p className="setup-error">{t("setup.refused", { status: l.refused })}</p>}
            {l.insecure && <p className="setup-error">{t("setup.insecure")}</p>}
            {l.personalName && <p className="setup-note setup-warn">{t("setup.personalName")}</p>}
            <label className="setup-check">
              <input
                type="checkbox"
                checked={l.direct}
                disabled={busy}
                onChange={(e) =>
                  void act({ action: "village_direct", link: l.id, direct: e.target.checked }, t(e.target.checked ? "setup.directOn" : "setup.directOff", { name: l.name }))
                }
              />
              <span>
                <b>{t("setup.direct")}</b>
              </span>
            </label>
            {/* The exact list stays word for word, one click away (HAM-22: long privacy texts in a <details>). */}
            <details className="plus">
              <summary>{t("setup.directMore")}</summary>
              <p>{t("setup.directNote")}</p>
            </details>
            {state.missions?.links.some((m) => m.id === l.id) && (
              <LinkMissions missions={state.missions} link={state.missions.links.find((m) => m.id === l.id)!} name={l.name} onToast={onToast} />
            )}
            {l.direct && !l.costs && (
              <p className="setup-note">
                {t("setup.costsAsk")}{" "}
                <button type="button" disabled={busy} onClick={() => void act({ action: "village_direct", link: l.id, direct: true }, t("setup.costsOn", { name: l.name }))}>
                  {t("setup.costsConfirm")}
                </button>
              </p>
            )}
            <footer>
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={() => {
                  const name = window.prompt(t("setup.rename"), l.name)?.trim();
                  if (name && name !== l.name) void act({ action: "village_rename", link: l.id, name }, t("setup.renamed", { name }));
                }}
              >
                {t("setup.rename")}
              </button>
              <button type="button" className="ghost" disabled={busy} onClick={() => setEditing(l.id)}>
                {t("setup.folders")}
              </button>
              <span className="spacer" />
              <button type="button" className="link danger" disabled={busy} onClick={() => void act({ action: "village_logout", link: l.id }, t("setup.unlinked", { name: l.name }))}>
                {t("setup.unlink")}
              </button>
            </footer>
          </div>
        ),
      )}

      {v.pending ? (
        <div className="setup-link">
          <p>
            {t("setup.enterCode")}<b className="setup-code">{v.pending.code}</b>
          </p>
          <p className="setup-note">
            <a href={v.pending.uri} target="_blank" rel="noreferrer">
              {t("setup.openCode")}
            </a>{" "}
            {t("setup.codeNote")}
          </p>
        </div>
      ) : adding ? (
        <LinkForm
          home={state.home}
          suggestions={suggestions}
          busy={busy}
          onCancel={() => setAdding(false)}
          onSubmit={async (name, url, scope) => {
            const res = await act({ action: "village_login", url, scope, ...(name ? { name } : {}) });
            if (res) {
              setAdding(false);
              // The site opens on the code page; the desktop app opens it in the browser.
              if (isSafeVerificationUrl(res.result?.uri)) window.open(res.result.uri, "_blank", "noopener");
            }
          }}
        />
      ) : (
        <>
          {v.error && <p className="setup-error">{t("setup.failed", { error: (v.errorCode && tCode(`err.${v.errorCode}`)) || v.error })}</p>}
          <footer>
            <button type="button" className={primary ? "primary" : undefined} disabled={busy} onClick={() => setAdding(true)}>
              {t("setup.link")}
            </button>
          </footer>
        </>
      )}
    </section>
  );
}

function LinkForm(props: {
  home: string;
  suggestions: string[];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (name: string, url: string, scope: Scope) => void;
}) {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? "");
  const [url, setUrl] = useState("");
  return (
    <ScopeEditor
      initial={{ include: [], exclude: [] }}
      home={props.home}
      suggestions={props.suggestions}
      busy={props.busy}
      submitLabel={t("setup.linkSubmit")}
      onCancel={props.onCancel}
      onSubmit={(scope) => {
        if (name.trim()) localStorage.setItem(NAME_KEY, name.trim());
        props.onSubmit(name.trim(), url.trim(), scope);
      }}
    >
      <label>
        <span>
          {t("setup.buildingName")} <em>{t("common.optional")}</em>
        </span>
        <input value={name} placeholder={t("setup.buildingPlaceholder")} maxLength={40} onChange={(e) => setName(e.target.value)} disabled={props.busy} />
      </label>
      <label>
        <span>
          {t("setup.village")} <em>{t("setup.villageHint")}</em>
        </span>
        <input value={url} placeholder="https://…" required type="url" onChange={(e) => setUrl(e.target.value)} disabled={props.busy} spellCheck={false} />
      </label>
    </ScopeEditor>
  );
}

/** Folders a village may see: suggestions from the agents at work, or any folder typed in. */
function ScopeEditor(props: {
  initial: Scope;
  home: string;
  suggestions: string[];
  busy: boolean;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (scope: Scope) => void;
  children?: React.ReactNode;
}) {
  const [include, setInclude] = useState(props.initial.include);
  const [exclude, setExclude] = useState(props.initial.exclude);
  const [typed, setTyped] = useState("");
  const [typedEx, setTypedEx] = useState("");
  const add = (list: string[], set: (x: string[]) => void, p: string) => {
    const t = tildePath(p, props.home);
    if (t && !list.includes(t)) set([...list, t]);
  };
  const extra = props.suggestions.filter((s) => !include.includes(s));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const inc = typed.trim() ? [...include, tildePath(typed.trim(), props.home)] : include;
    const exc = typedEx.trim() ? [...exclude, tildePath(typedEx.trim(), props.home)] : exclude;
    if (!inc.length) return;
    props.onSubmit({ include: inc, exclude: exc });
  };

  return (
    <form className="setup-link scope-editor" onSubmit={submit}>
      {props.children}
      <span className="scope-label">{t("scope.label")}</span>
      <div className="scope-chips">
        {include.map((f) => (
          <span key={f} className="scope-chip">
            {f}
            <button type="button" aria-label={t("common.remove", { label: f })} onClick={() => setInclude(include.filter((x) => x !== f))}>
              ✕
            </button>
          </span>
        ))}
        {!include.length && <em className="muted">{t("scope.none")}</em>}
      </div>
      {extra.length > 0 && (
        <div className="scope-chips">
          {extra.map((f) => (
            <button key={f} type="button" className="scope-suggest" onClick={() => add(include, setInclude, f)}>
              ＋ {f}
            </button>
          ))}
          {!include.includes("~") && (
            <button type="button" className="scope-suggest" onClick={() => add(include, setInclude, "~")}>
              {t("scope.all")}
            </button>
          )}
        </div>
      )}
      <input value={typed} placeholder={t("scope.addPlaceholder")} onChange={(e) => setTyped(e.target.value)} disabled={props.busy} spellCheck={false} />
      <span className="scope-label">{t("scope.except")}</span>
      <div className="scope-chips">
        {exclude.map((f) => (
          <span key={f} className="scope-chip ex">
            {f}
            <button type="button" aria-label={t("common.remove", { label: f })} onClick={() => setExclude(exclude.filter((x) => x !== f))}>
              ✕
            </button>
          </span>
        ))}
      </div>
      <input value={typedEx} placeholder={t("scope.excludePlaceholder")} onChange={(e) => setTypedEx(e.target.value)} disabled={props.busy} spellCheck={false} />
      <footer>
        <button type="submit" className="primary" disabled={props.busy || (!include.length && !typed.trim())}>
          {props.submitLabel}
        </button>
        <button type="button" className="ghost" onClick={props.onCancel} disabled={props.busy}>
          {t("common.cancel")}
        </button>
      </footer>
    </form>
  );
}

/**
 * The look of the hamlet. Same ids and storage key as the engine's PACK_CHOICES / choosePack
 * (copied rather than imported: engine.ts pulls three.js into the main bundle).
 */
const PACKS = [
  { id: "cosy", label: () => t("pack.cosy") },
  { id: "classic", label: () => t("pack.classic") },
];
const PACK_KEY = "hameau.pack";

/**
 * FR / EN for the whole interface: remembered in this browser (and shared with the village site
 * through a cookie), and sent to the local service so every window of the machine follows
 * (web/src/langSync.ts).
 */
function LangSection() {
  const current = useLang();
  return (
    <section>
      <h3>{t("lang.label")}</h3>
      <div className="scope-chips" role="group" aria-label={t("lang.switch")}>
        {LANGS.map((l) => (
          <button
            key={l}
            type="button"
            lang={l}
            className={l === current ? "scope-chip" : "scope-suggest"}
            aria-pressed={l === current}
            onClick={() => setLang(l)}
          >
            {l === "fr" ? "FR · Français" : "EN · English"}
          </button>
        ))}
      </div>
    </section>
  );
}

function StyleSection({ brand, brandDefault, onToast }: { brand?: string; brandDefault?: boolean; onToast: Props["onToast"] }) {
  const fromUrl = new URLSearchParams(location.search).get("pack");
  const current = [fromUrl, localStorage.getItem(PACK_KEY)].find((id) => id && PACKS.some((p) => p.id === id)) ?? "cosy";
  // The default name is shown as the placeholder, in the current language.
  const [sign, setSign] = useState(brandDefault ? "" : (brand ?? ""));
  const saveSign = (e: FormEvent) => {
    e.preventDefault();
    postAction({ action: "set_brand", name: sign })
      .then((r) => onToast(t("setup.signSaved", { brand: (r as { result?: { brand?: string } }).result?.brand || sign || t("brand.default") })))
      .catch((err: Error) => onToast(err.message, "error"));
  };
  return (
    <section>
      <h3>{t("setup.lookTitle")}</h3>
      {brand !== undefined && (
        <form onSubmit={saveSign}>
          <label>
            <span>
              {t("setup.sign")} <em>{t("setup.signHint")}</em>
            </span>
            <input value={sign} maxLength={40} placeholder={t("brand.default")} onChange={(e) => setSign(e.target.value)} />
          </label>
          <footer>
            <button type="submit">{t("common.save")}</button>
          </footer>
        </form>
      )}
      <span className="scope-label">{t("setup.style")}</span>
      <div className="scope-chips">
        {PACKS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={p.id === current ? "scope-chip" : "scope-suggest"}
            aria-pressed={p.id === current}
            onClick={() => {
              if (p.id === current) return;
              localStorage.setItem(PACK_KEY, p.id);
              location.reload(); // the models are loaded once per page
            }}
          >
            {p.label()}
          </button>
        ))}
      </div>
      {fromUrl && <p className="setup-note">{t("setup.packForced", { id: fromUrl })}</p>}
    </section>
  );
}



/** The account on the linked server, in its own words (label, link). Shown only: Hameau locks nothing. */
function AccountSection({ state }: { state: HameauState }) {
  const a = state.account;
  return (
    <section>
      <h3>{t("account.mine")}</h3>
      <p>
        {a.label ? <b>{a.label}</b> : null}
        {a.login ? <span className="muted">{a.label ? " · " : ""}{a.login}</span> : null}
      </p>
      <p className="setup-note">
        {t("account.note")}
        {a.url ? (
          <>
            {" "}
            <a href={a.url} target="_blank" rel="noreferrer">
              {t("account.open")}
            </a>
          </>
        ) : null}
      </p>
    </section>
  );
}
