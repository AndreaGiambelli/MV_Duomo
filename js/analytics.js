"use strict";

// The analytics layer for Le luci in Duomo: one small interface the page
// calls, whatever provider stands behind it.
//
//   LuciAnalytics.track(name, props)   one event, checked against EVENTS
//   LuciAnalytics.once(key, fn)        run fn only the first time key is seen
//   LuciAnalytics.enabled              false when mode is "off"
//   LuciAnalytics.log                  the events so far ("dev" mode only)
//
// Every event must be listed in EVENTS with the properties it may carry,
// all required unless listed in OPTIONAL. Anything else is dropped (and
// reported in "dev" mode): an unknown event or property is left out; an
// event with a missing or invalid value is not sent at all, rather than
// sent wrong. This is
// what keeps personal data out -- no free text reaches an adapter, only
// enums, years, counts and short identifiers of public things (a sign, a
// photo, a section).
//
// Adapters receive { name, props } and do the sending. Today there is only
// the development adapter (console + debug panel). docs/analytics.md has
// the taxonomy, the metrics it allows, and how to plug in Umami or
// Plausible without touching the page's code.

(function () {
  const config = window.ANALYTICS_CONFIG || {};
  const params = new URLSearchParams(location.search);

  /// The taxonomy ///

  // property types: a list of allowed values, or one of these
  const ID = /^[a-z0-9][a-z0-9_-]{0,47}$/; // sections, signs, photos, files
  const T = {
    id: (v) => typeof v === "string" && ID.test(v),
    year: (v) => Number.isInteger(v) && v >= 1945 && v <= 1999,
    seconds: (v) => Number.isInteger(v) && v >= 0 && v <= 86400,
    percent: (v) => [25, 50, 75, 100].includes(v),
    bool: (v) => typeof v === "boolean",
    host: (v) => typeof v === "string" && /^[a-z0-9.-]{1,80}$/.test(v),
    path: (v) => typeof v === "string" && /^\/[\w\-./]{0,120}$/.test(v),
    text: (v) => typeof v === "string" && v.length <= 120, // sanitized error messages only
  };
  const oneOf = (...values) => (v) => values.includes(v);
  const DEVICE = oneOf("phone", "tablet", "desktop");
  const OUTCOME = oneOf("ok", "network", "unavailable", "disabled", "rejected");
  const PATH = oneOf("materiale", "ricordo");
  const BUCKET = oneOf("0-10s", "10-30s", "30-60s", "1-3m", "3-10m", "10m+");

  const EVENTS = {
    // traffic
    page_view: { path: T.path, referrer_host: T.host, device: DEVICE, reduced_motion: T.bool },
    // reading
    section_view: { section: T.id },
    section_time: { section: T.id, seconds: T.seconds, bucket: BUCKET },
    // intentional exploration
    year_select: { year: T.year, control: oneOf("dock", "dock_range", "timeline") },
    sign_inspect: { sign: T.id, view: oneOf("timeline", "catalog", "treemap") },
    photo_open: { photo: T.id, from: oneOf("strip", "archive", "browse") },
    video_play: { video: T.id },
    video_progress: { video: T.id, percent: T.percent },
    video_complete: { video: T.id },
    // navigation
    nav_click: { target: T.id, menu: oneOf("topbar", "sections_menu", "partecipa_menu", "scroll_cue", "brand") },
    outbound_click: { host: T.host },
    notice_open: { doc: oneOf("privacy", "materiali") },
    // the poll: never the answer
    poll_answer_select: {},
    poll_submit: {},
    poll_result: { outcome: OUTCOME },
    // contributions: never what was written or sent
    contrib_open: { path: PATH },
    contrib_close: { path: PATH },
    contrib_invalid: { path: PATH, field: oneOf("files", "text", "rights", "email", "consent") },
    contrib_submit: { path: PATH, mode: oneOf("caricamento", "segnalazione", "testo"), files: oneOf("0", "1", "2-5", "6-10") },
    contrib_result: { path: PATH, outcome: OUTCOME },
    // sharing
    share: { context: oneOf("poll"), method: oneOf("native", "clipboard", "manual") },
    // technical errors
    error: { kind: oneOf("js", "promise", "resource"), source: T.id, message: T.text },
  };

  // the only properties an event may go without
  const OPTIONAL = new Set(["page_view.referrer_host"]);

  /// Mode and adapter ///

  function resolveMode() {
    const forced = params.get("analytics");
    if (forced === "dev" || forced === "off") return forced;
    const mode = config.mode || "auto";
    if (mode !== "auto") return mode;
    const local = ["localhost", "127.0.0.1", "[::1]", ""].includes(location.hostname) || location.protocol === "file:";
    return local ? "dev" : "off";
  }

  const startedAt = performance.now();
  const log = [];

  // Development: the console and, if asked, an on-page panel. Nothing
  // leaves the browser, nothing is stored beyond this page's memory.
  function createDevAdapter() {
    const panelOn = config.debugPanel || params.has("analytics-debug");
    let panel = null;
    if (panelOn) {
      const build = () => {
        panel = createPanel();
        log.forEach(addToPanel);
      };
      if (document.body) build();
      else document.addEventListener("DOMContentLoaded", build, { once: true });
    }
    function addToPanel(event) {
      if (!panel) return;
      const li = document.createElement("li");
      const when = document.createElement("span");
      when.className = "an-panel__t";
      when.textContent = event.t.toFixed(1) + "s";
      const name = document.createElement("b");
      name.textContent = event.name;
      const props = document.createElement("span");
      props.className = "an-panel__props";
      props.textContent = Object.entries(event.props)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
      li.append(when, " ", name, " ", props);
      panel.list.prepend(li);
      while (panel.list.children.length > 60) panel.list.lastChild.remove();
      panel.count.textContent = log.length;
    }
    return {
      name: "dev",
      send(event) {
        if (config.console !== false) console.debug("[analytics]", event.name, event.props);
        addToPanel(event);
      },
      warn(message, detail) {
        console.warn("[analytics] " + message, detail || "");
      },
    };
  }

  function createPanel() {
    const style = document.createElement("style");
    style.textContent = `
      .an-panel { position: fixed; right: 12px; bottom: 12px; z-index: 90; width: min(420px, calc(100vw - 24px));
        max-height: 46vh; display: flex; flex-direction: column; border: 1px dashed rgb(124 214 255 / .6);
        border-radius: 12px; background: rgb(0 9 28 / .95); color: #cdc6ad;
        font: 12px/1.45 "JetBrains Mono", ui-monospace, monospace; }
      .an-panel header { display: flex; align-items: center; gap: 8px; padding: 6px 10px; color: #7cd6ff;
        border-bottom: 1px solid rgb(205 198 173 / .16); }
      .an-panel header span { flex: 1; }
      .an-panel button { border: 1px solid rgb(205 198 173 / .3); border-radius: 6px; background: none;
        color: inherit; font: inherit; padding: 2px 8px; cursor: pointer; }
      .an-panel ol { margin: 0; padding: 6px 10px; overflow: auto; list-style: none; }
      .an-panel li { padding: 2px 0; border-bottom: 1px solid rgb(205 198 173 / .08); }
      .an-panel b { color: #ece6d3; font-weight: 500; }
      .an-panel__t { color: #8a8a96; }
      .an-panel__props { color: #9bbdd9; word-break: break-word; }
      .an-panel.is-min ol { display: none; }`;
    const root = document.createElement("section");
    root.className = "an-panel";
    root.setAttribute("aria-label", "Analytics, eventi di sviluppo");
    root.innerHTML = `<header><span>analytics · dev · <i class="an-panel__count">0</i> eventi</span>
      <button type="button" data-flush title="Invia ora i tempi per sezione, come all'uscita">flush</button>
      <button type="button" data-clear>svuota</button>
      <button type="button" data-min>–</button></header><ol></ol>`;
    const list = root.querySelector("ol");
    root.querySelector("[data-clear]").addEventListener("click", () => (list.innerHTML = ""));
    root.querySelector("[data-min]").addEventListener("click", () => root.classList.toggle("is-min"));
    root.querySelector("[data-flush]").addEventListener("click", () => document.dispatchEvent(new CustomEvent("analytics:flush")));
    document.head.append(style);
    document.body.append(root);
    return { list, count: root.querySelector(".an-panel__count") };
  }

  const mode = resolveMode();
  const adapter = mode === "dev" ? createDevAdapter() : null;
  if (mode !== "dev" && mode !== "off") {
    // a provider named in the config but not written yet: measure nothing
    console.warn(`[analytics] nessun adapter per «${mode}»: analytics disattivati`);
  }

  /// The interface ///

  const seen = new Set();

  function track(name, props = {}) {
    if (!adapter) return;
    const schema = EVENTS[name];
    if (!schema) return adapter.warn("evento sconosciuto, scartato:", name);
    Object.keys(props).forEach((key) => {
      if (!schema[key]) adapter.warn(`proprietà «${key}» non prevista per ${name}, scartata`);
    });
    const clean = {};
    for (const [key, check] of Object.entries(schema)) {
      const value = props[key];
      if (value === undefined || value === null) {
        if (OPTIONAL.has(`${name}.${key}`)) continue;
        return adapter.warn(`${name} senza «${key}»: evento scartato`);
      }
      if (!check(value)) return adapter.warn(`valore non valido per ${name}.${key}: evento scartato`, value);
      clean[key] = value;
    }
    const event = { name, props: clean, t: (performance.now() - startedAt) / 1000 };
    log.push(event);
    if (log.length > 500) log.shift();
    adapter.send(event);
  }

  // the first time only: one section reached, one year explored...
  function once(key, fn) {
    if (seen.has(key)) return false;
    seen.add(key);
    fn();
    return true;
  }

  /// Traffic: the page view ///

  function device() {
    const w = innerWidth;
    return w < 720 ? "phone" : w < 1100 ? "tablet" : "desktop";
  }

  function referrerHost() {
    try {
      const host = document.referrer ? new URL(document.referrer).hostname : "";
      return host && host !== location.hostname ? host.toLowerCase() : null;
    } catch (error) {
      return null;
    }
  }

  /// Technical errors: few, short, without addresses ///

  const MAX_ERRORS = 5;
  let errors = 0;
  const fileOf = (url) => {
    const base = String(url || "").split(/[?#]/)[0].split("/").pop().toLowerCase();
    return base.replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9_-]/g, "-").slice(0, 48) || "page";
  };
  // no URLs, query strings or long numbers in what gets recorded
  const sanitize = (message) =>
    String(message || "")
      .replace(/https?:\/\/\S+/g, "<url>")
      .replace(/\d{5,}/g, "<n>")
      .slice(0, 120);
  function reportError(kind, source, message) {
    if (errors >= MAX_ERRORS) return;
    once(`error:${kind}:${source}:${message}`, () => {
      errors += 1;
      track("error", { kind, source: fileOf(source), message: sanitize(message) });
    });
  }

  if (adapter) {
    addEventListener("error", (event) => {
      const target = event.target;
      // a failed image, video or script: reported by its file name only
      if (target && target !== window && (target.src || target.currentSrc || target.href)) {
        reportError("resource", target.currentSrc || target.src || target.href, target.tagName.toLowerCase());
      } else {
        reportError("js", event.filename, event.message);
      }
    }, true);
    addEventListener("unhandledrejection", (event) => {
      const reason = event.reason;
      reportError("promise", "page", reason && reason.message ? reason.message : reason);
    });

    const pageView = () =>
      track("page_view", {
        path: location.pathname || "/",
        referrer_host: referrerHost(),
        device: device(),
        reduced_motion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", pageView, { once: true });
    else pageView();
  }

  window.LuciAnalytics = {
    enabled: !!adapter,
    mode,
    track,
    once,
    log,
    EVENTS,
  };
})();
