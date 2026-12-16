import { useEffect, useRef, useState } from "react";
import type { Contact } from "../contacts.ts";
import { OfficeEngine, type BoardRow, type OfficeEvent } from "./engine.ts";
import { Bubbles, talksToYou } from "./Bubbles.tsx";
import { Dialogue } from "./Dialogue.tsx";
import { Finder, Register, ScreenView, useRegister } from "./Panels.tsx";
import { setSound, soundOn, sounds } from "./sound.ts";
import { GeoError, askGeo, fetchWeather, forcedWeather, forgetGeo, savedGeo } from "./weather.ts";
import { currentHour, skyAt, type Weather } from "./world.ts";
import { t, tFixed, useLang } from "../i18n.ts";
import { inDesktopApp } from "../desktopApp.ts";
import { isTextField } from "../keys.ts";

const WEATHER_ICON: Record<Weather["kind"], string> = { clear: "☀️", cloudy: "☁️", rain: "🌧", storm: "⛈", snow: "❄️", fog: "🌫" };

/**
 * The real weather (opt-in): refreshed every 15 minutes. The position is asked only when the
 * person turns it on; refused or not found, the weather stays off, said quietly in the pill.
 */
function useWeather(onToast: (m: string, k?: "info" | "error") => void) {
  const [weather, setWeather] = useState<Weather | null>(forcedWeather);
  const [geo, setGeo] = useState(savedGeo);
  const [noPlace, setNoPlace] = useState<GeoError["reason"] | null>(null);
  const asking = useRef(false);
  useEffect(() => {
    if (forcedWeather() || !geo) return;
    let alive = true;
    const load = () =>
      fetchWeather(geo)
        .then((w) => alive && setWeather(w))
        .catch(() => {
          /* offline: keep the last one */
        });
    void load();
    const t = setInterval(load, 15 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [geo]);
  const toggle = () => {
    if (geo) {
      forgetGeo();
      setGeo(null);
      setWeather(forcedWeather());
      return;
    }
    if (asking.current) return; // a second click while the system asks
    asking.current = true;
    if (!noPlace) onToast(t("o3.weatherAsking"));
    askGeo()
      .then((g) => {
        setNoPlace(null);
        setGeo(g);
        onToast(t("o3.weatherOn"));
      })
      .catch((e: unknown) => setNoPlace(e instanceof GeoError ? e.reason : "unavailable"))
      .finally(() => {
        asking.current = false;
      });
  };
  return { weather, on: !!geo || !!forcedWeather(), noPlace, toggle };
}

interface Props {
  /** The name on the signs (applied when the engine supports it). */
  brand?: string;
  contacts: Contact[];
  selected: string | null;
  onSelect: (agentId: string | null) => void;
  unread: Set<string>;
  /** Missions in progress, for the orchestrator's whiteboard. */
  board: BoardRow[];
  onTerminal: (agentId: string) => void;
  onChat: (agentId: string) => void;
  onToast: (msg: string, kind?: "info" | "error") => void;
  /** WebGL or the models failed: the caller shows the message and keeps the conversations. */
  onFail: (msg: string) => void;
}

function useClock() {
  const [h, setH] = useState(currentHour());
  useEffect(() => {
    const t = setInterval(() => setH(currentHour()), new URLSearchParams(location.search).has("timelapse") ? 200 : 15_000);
    return () => clearInterval(t);
  }, []);
  return h;
}

export default function Office3D({ brand, contacts, selected, onSelect, unread, board, onTerminal, onChat, onToast, onFail }: Props) {
  useLang();
  const hostRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<OfficeEngine | null>(null);
  const [tick, setTick] = useState(0);
  const [tv, setTv] = useState(false);
  const [prefill, setPrefill] = useState<{ for: string; text: string } | null>(null);
  const [hostEvent, setHostEvent] = useState<{ kind: "in" | "out" | "click"; first: string; n: number } | null>(null);
  const [finder, setFinder] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [screenId, setScreenId] = useState<string | null>(null);
  const [sound, setSoundState] = useState(soundOn);
  const register = useRegister();
  const { weather, on: weatherOn, noPlace, toggle: toggleWeather } = useWeather(onToast);
  const contactsRef = useRef(contacts);
  contactsRef.current = contacts;
  const onEvent = (e: OfficeEvent) => {
    register.add(e);
    // A session with a host application is announced there: no sound here for its questions and its ends.
    if ((e.kind === "blocked" || e.kind === "done") && contactsRef.current.find((c) => c.id === e.id)?.host) return;
    ({ arrive: sounds.traverse, leave: sounds.traverseOut, report: sounds.paper, done: sounds.party, blocked: sounds.ping, compact: () => {}, visit: () => {} })[e.kind]();
  };
  const cbRef = useRef({ onSelect, onFail, onEvent });
  cbRef.current = { onSelect, onFail, onEvent };
  const hour = useClock();
  const sky = skyAt(hour);

  useEffect(() => {
    let e: OfficeEngine;
    try {
      e = new OfficeEngine(hostRef.current!, {
        // the receptionist isn't an agent: a click makes her tell a joke
        onPick: (id) => {
          if (id === "host") setHostEvent((h) => ({ kind: "click", first: "", n: (h?.n ?? 0) + 1 }));
          else if (id === "register") {
            sounds.paper();
            setRegisterOpen((o) => !o);
          } else if (id.startsWith("screen:")) setScreenId(id.slice(7));
          else cbRef.current.onSelect(id);
        },
        onEvent: (ev) => cbRef.current.onEvent(ev),
        onError: (msg) => cbRef.current.onFail(msg),
        onScene: () => setTick((t) => t + 1),
        onArrival: (first) => setHostEvent((h) => ({ kind: "in", first, n: (h?.n ?? 0) + 1 })),
        onDeparture: (first) => setHostEvent((h) => ({ kind: "out", first, n: (h?.n ?? 0) + 1 })),
      });
    } catch (err) {
      cbRef.current.onFail(t("o3.unavailable", { error: (err as Error).message }));
      return;
    }
    if (import.meta.env.DEV) (window as unknown as { __office: OfficeEngine }).__office = e;
    setEngine(e);
    return () => {
      e.dispose();
      setEngine(null);
    };
  }, []);

  useEffect(() => {
    engine?.setData(contacts, selected);
  }, [engine, contacts, selected]);
  useEffect(() => {
    if (brand) engine?.setBrand(brand);
  }, [engine, brand]);
  useEffect(() => {
    engine?.setBoard(board);
  }, [engine, board]);
  useEffect(() => {
    engine?.setWeather(weather);
  }, [engine, weather]);
  // the murmur restarts with the page if the sounds were left on (after the first click)
  useEffect(() => {
    if (!sound) return;
    const start = () => setSound(true);
    window.addEventListener("pointerdown", start, { once: true });
    return () => window.removeEventListener("pointerdown", start);
  }, [sound]);
  // Paulette animates while she speaks
  useEffect(() => {
    if (hostEvent) engine?.hostTalk(hostEvent.kind === "click" ? 6500 : 5200);
  }, [engine, hostEvent]);

  // A selected agent opens the dialogue: the camera comes down in front of it.
  // (again when agents appear: a deep link may point at one not spawned yet)
  useEffect(() => {
    if (!engine) return;
    if (selected) engine.enterDialogue(selected);
    else engine.exitDialogue();
  }, [engine, selected, tick]);

  // TV mode: the office fills the window (and the screen if allowed), the camera turns slowly.
  useEffect(() => {
    engine?.setTv(tv);
    if (tv) cbRef.current.onSelect(null);
  }, [engine, tv]);
  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement) setTv(false);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  const toggleTv = () => {
    if (tv) {
      setTv(false);
      if (document.fullscreenElement) void document.exitFullscreen();
      return;
    }
    setTv(true);
    void hostRef.current?.requestFullscreen?.().catch(() => {
      /* refused: filling the window is enough */
    });
  };

  // Esc closes what's open, then leaves the dialogue and TV mode; "/" finds someone.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTextField(e.target)) return;
      if (e.key === "/" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setFinder(true);
        return;
      }
      if (e.key !== "Escape") return;
      setFinder(false);
      setRegisterOpen(false);
      setScreenId(null);
      setTv(false);
      cbRef.current.onSelect(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const current = contacts.find((c) => c.id === selected);
  const screenC = contacts.find((c) => c.id === screenId);
  const managerOf = (c: Contact) => contacts.find((x) => x.id === c.managerId);
  const blocked = contacts.filter((c) => c.status === "blocked" && talksToYou(c));
  const hh = Math.floor(sky.hour);
  const mm = Math.floor((sky.hour - hh) * 60);
  return (
    <div className="office-canvas o3" ref={hostRef} data-tv={tv || undefined}>
      <div className="o3-sky" aria-hidden="true">
        <div className="o3-stars" />
        <div className="o3-sun" />
        <div className="o3-moon" />
        <div className="o3-cloud c1" />
        <div className="o3-cloud c2" />
        <div className="o3-cloud c3" />
        <div className="o3-cloud c4" />
        <div className="o3-cloud c5" />
        <div className="o3-overcast" />
        <div className="o3-flash" />
      </div>
      <div className="o3-fog" aria-hidden="true" />
      <div className="o3-clock" title={t("o3.clockTitle")}>
        <b>{`${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`}</b>
        <span>{tFixed(sky.label)}</span>
        <button
          type="button"
          className="o3-weather"
          data-on={weatherOn || undefined}
          data-noplace={(!weatherOn && noPlace) || undefined}
          onClick={toggleWeather}
          title={
            weatherOn
              ? t("o3.weatherOnTitle")
              : noPlace === "denied"
                ? t(inDesktopApp() ? "o3.weatherDeniedApp" : "o3.weatherDeniedWeb")
                : noPlace
                  ? t("o3.weatherUnavailable")
                  : t("o3.weatherOffTitle")
          }
        >
          {weather
            ? `${WEATHER_ICON[weather.kind]} ${weather.temp !== null ? `${Math.round(weather.temp)}°` : tFixed(weather.label)}`
            : noPlace && !weatherOn
              ? t("o3.weatherNoPlace")
              : t("o3.weather")}
        </button>
      </div>
      {blocked.length > 0 && !current && (
        <div className="o3-alerts" role="status">
          {blocked.map((c) => (
            <button key={c.id} type="button" onClick={() => onSelect(c.id)}>
              <span className="o3-alert-dot" /> <b>{c.first}</b> {t("phrase.blocked")}{c.host && ` ${t("hosted.in", { host: c.host })}`} <em>{t("o3.go")}</em>
            </button>
          ))}
        </div>
      )}
      <div className="office-zoom">
        <button type="button" className="icon" onClick={() => engine?.zoomBy(1.25)} aria-label={t("o3.zoomIn")}>+</button>
        <button type="button" className="icon" onClick={() => engine?.zoomBy(0.8)} aria-label={t("o3.zoomOut")}>−</button>
        <button type="button" className="icon" onClick={() => engine?.recenter()} aria-label={t("o3.recenter")} title={t("o3.recenter")}>⌂</button>
        <button type="button" className="icon" onClick={() => setFinder(true)} aria-label={t("o3.find")} title={t("o3.findTitle")}>
          ⌕
        </button>
        <button
          type="button"
          className="icon"
          aria-pressed={sound}
          onClick={() => {
            setSound(!sound);
            setSoundState(!sound);
          }}
          aria-label={sound ? t("o3.soundOff") : t("o3.soundOn")}
          title={sound ? t("o3.soundOff") : t("o3.soundOnTitle")}
        >
          {sound ? "🔊" : "🔇"}
        </button>
        <button type="button" className="icon o3-tv" onClick={toggleTv} aria-pressed={tv} title={tv ? t("o3.tvOff") : t("o3.tvOn")}>
          TV
        </button>
      </div>
      {finder && <Finder contacts={contacts} onGo={(id) => engine?.peek(id)} onTalk={(id) => onSelect(id)} onClose={() => setFinder(false)} />}
      {registerOpen && (
        <Register
          events={register.events}
          onPick={(id) => {
            setRegisterOpen(false);
            engine?.peek(id);
          }}
          onClose={() => setRegisterOpen(false)}
        />
      )}
      {screenC && (
        <ScreenView
          c={screenC}
          onClose={() => setScreenId(null)}
          onTerminal={() => onTerminal(screenC.id)}
          onTalk={() => {
            setScreenId(null);
            onSelect(screenC.id);
          }}
        />
      )}
      <Bubbles engine={engine} tick={tick} contacts={contacts} unread={unread} selected={selected} onOpen={(id) => onSelect(id)} hostEvent={hostEvent} />
      {current && !tv && (
        <Dialogue
          key={current.id}
          c={current}
          manager={managerOf(current)}
          prefill={prefill?.for === current.id ? prefill.text : ""}
          onClose={() => {
            setPrefill(null);
            onSelect(null);
          }}
          onTerminal={() => onTerminal(current.id)}
          onChat={() => onChat(current.id)}
          onAskManager={(about) => {
            const m = managerOf(about);
            if (!m) return;
            setPrefill({ for: m.id, text: t("o3.about", { first: about.first, name: about.name }) });
            onSelect(m.id);
          }}
          onToast={onToast}
        />
      )}
    </div>
  );
}
