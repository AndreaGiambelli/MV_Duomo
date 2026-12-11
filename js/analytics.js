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
// Adapters receive { name, props } and do the sending: the development
// adapter (console + debug panel) and "server", Research Analytics V1
// (docs/research-analytics.md): the visit's events, kept in memory and sent
// to /api/analytics/events with navigator.sendBeacon when the page is
// hidden or left, at most twice per visit, never retried. The server only
// keeps daily counters. EVENTS is mirrored, value by value, in
// backend/modules/research-analytics/taxonomy.js (a test compares them).

(function () {
  // The taxonomy's version: raise it whenever an event or a property is
  // added, removed or changes meaning (docs/analytics.md, "Versioni").
  // Every event carries it as `v`, outside its props; an adapter decides
  // how to send it (docs/analytics.md, "Collegare un provider").
  const TAXONOMY_VERSION = "1.1";

  const config = window.ANALYTICS_CONFIG || {};
  // development switches (?analytics=, ?analytics-debug) count only on a
  // local machine (js/environment.js): a published page ignores them; the
  // campaign tags (utm_*) are data and are read everywhere (readUtm)
  const env = window.LuciEnv || { local: false, params: new URLSearchParams() };
  const devParams = env.params;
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
    // a campaign tag: lower case, short, no spaces, no addresses
    utm: (v) => typeof v === "string" && /^[a-z0-9][a-z0-9_.+-]{0,39}$/.test(v),
  };
  const oneOf = (...values) => (v) => values.includes(v);
  const DEVICE = oneOf("phone", "tablet", "desktop");
  const OUTCOME = oneOf("ok", "network", "unavailable", "disabled", "rejected");
  const PATH = oneOf("materiale", "ricordo");
  const BUCKET = oneOf("0-10s", "10-30s", "30-60s", "1-3m", "3-10m", "10m+");
  const TRIGGER = oneOf("user", "autoplay");
  // technical errors: categories decided here, never the browser's message
  const ERROR_CODE = oneOf(
    "type_error", "reference_error", "syntax_error", "range_error",
    "network_error", "abort_error", "security_error", "other_error",
    "image", "video", "audio", "script", "stylesheet", "other_resource"
  );

  const EVENTS = {
    // traffic
    page_view: {
      path: T.path, referrer_host: T.host, device: DEVICE, reduced_motion: T.bool,
      // only these five URL parameters are ever read (readUtm below)
      utm_source: T.utm, utm_medium: T.utm, utm_campaign: T.utm, utm_content: T.utm, utm_term: T.utm,
    },
    // reading
    section_view: { section: T.id },
    // active_s: with someone there (see IDLE in analytics-bindings.js);
    // visible_s: on screen, whether or not anyone moved; bucket: active_s
    section_time: { section: T.id, active_s: T.seconds, visible_s: T.seconds, bucket: BUCKET },
    // intentional exploration
    year_select: { year: T.year, control: oneOf("dock", "dock_range", "timeline") },
    sign_inspect: { sign: T.id, view: oneOf("timeline", "catalog", "treemap") },
    photo_open: { photo: T.id, from: oneOf("strip", "archive", "browse") },
    video_play: { video: T.id, trigger: TRIGGER },
    video_progress: { video: T.id, percent: T.percent, trigger: TRIGGER },
    video_complete: { video: T.id, trigger: TRIGGER },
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
    contrib_submit: { path: PATH, mode: oneOf("caricamento", "segnalazione", "testo"), files: oneOf("0", "1", "2", "3") },
    contrib_result: { path: PATH, outcome: OUTCOME },
    // one attachment's upload attempt: never its name, size, content or id
    contrib_file: { outcome: oneOf("ok", "unsupported", "too_large", "network", "other") },
    // sharing
    share: { context: oneOf("poll"), method: oneOf("native", "clipboard", "manual") },
    // technical errors
    error: { kind: oneOf("js", "promise", "resource"), code: ERROR_CODE, origin: oneOf("app", "vendor", "other") },
  };

  // the only properties an event may go without
  const OPTIONAL = new Set([
    "page_view.referrer_host",
    "page_view.utm_source", "page_view.utm_medium", "page_view.utm_campaign",
    "page_view.utm_content", "page_view.utm_term",
  ]);

  /// Mode and adapter ///

  function resolveMode() {
    const mode = config.mode || "auto";
    if (!env.local) {
      // published: never the development adapter, whatever the config or
      // the URL say; "off", or "server" when the build wrote it
      // (MV_ANALYTICS_MODE=server, scripts/build.py): no URL turns it on
      return mode === "server" ? "server" : "off";
    }
    const forced = devParams.get("analytics");
    if (forced === "dev" || forced === "off") return forced;
    return mode === "auto" ? "dev" : mode;
  }

  // Research Analytics V1: the events of this visit, sent with sendBeacon
  // the first two times the page is hidden or left. Each sending carries
  // only what is new, so the server can add them up; after the second, the
  // rest is dropped. No retry, no queue kept anywhere, nothing stored in
  // the browser; nothing is sent while the visitor is reading.
  const MAX_SENDS = 2;
  const MAX_BATCH = 100;
  function createServerAdapter() {
    const endpoint = config.endpoint || "/api/analytics/events";
    let queue = [];
    let sends = 0;
    function beacon() {
      if (sends >= MAX_SENDS || !navigator.sendBeacon) return;
      // the section times still counting, first (js/analytics-bindings.js)
      document.dispatchEvent(new CustomEvent("analytics:flush"));
      if (queue.length === 0) return;
      const events = queue.slice(0, MAX_BATCH);
      queue = [];
      sends += 1;
      try {
        // a string: sent as text/plain, a simple request
        navigator.sendBeacon(endpoint, JSON.stringify({ v: TAXONOMY_VERSION, events }));
      } catch (error) {
        /* lost, as a closed tab would lose it */
      }
    }
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") beacon();
    });
    addEventListener("pagehide", beacon);
    return {
      name: "server",
      send(event) {
        if (sends < MAX_SENDS) queue.push({ name: event.name, props: event.props });
      },
      warn() {},
    };
  }

  const startedAt = performance.now();
  const log = [];

  // Development: the console and, if asked, an on-page panel. Nothing
  // leaves the browser, nothing is stored beyond this page's memory.
  function createDevAdapter() {
    const panelOn = config.debugPanel || devParams.has("analytics-debug");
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
      .an-panel.is-min ol { display: none; }
      body.show-dock .an-panel { bottom: 110px; } /* clear of the year slider */`;
    const root = document.createElement("section");
    root.className = "an-panel";
    root.setAttribute("aria-label", "Analytics, eventi di sviluppo");
    root.innerHTML = `<header><span>analytics v${TAXONOMY_VERSION} · dev · <i class="an-panel__count">0</i> eventi</span>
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
  const adapter = mode === "dev" ? createDevAdapter() : mode === "server" ? createServerAdapter() : null;
  if (mode !== "dev" && mode !== "off" && mode !== "server") {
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
      if (!check(value)) {
        // an optional property with an invalid value is left out, the event
        // still counts; a required one drops the event (as on the server)
        if (OPTIONAL.has(`${name}.${key}`)) {
          adapter.warn(`valore non valido per ${name}.${key}: proprietà omessa`, value);
          continue;
        }
        return adapter.warn(`valore non valido per ${name}.${key}: evento scartato`, value);
      }
      clean[key] = value;
    }
    const event = { name, props: clean, v: TAXONOMY_VERSION, t: (performance.now() - startedAt) / 1000 };
    if (mode === "dev") {
      log.push(event);
      if (log.length > 500) log.shift();
    }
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

  /// Technical errors: predefined codes only ///

  // The browser's message is looked at here, to pick a category, and never
  // sent: it can hold addresses, names or anything a page put in it.
  const MAX_ERRORS = 5;
  let errors = 0;
  const OWN = /\/(js|css|svg|img|video|audio)\/|\/articolo\.html|\/logos\.csv|\/karaoke\.srt/;
  function originOf(url) {
    if (!url) return "other";
    try {
      const u = new URL(url, location.href);
      if (u.origin !== location.origin) return "other";
      // third-party code and fonts, served from this site (js/vendor, fonts)
      if (/\/js\/vendor\/|\/fonts\//.test(u.pathname)) return "vendor";
      return OWN.test(u.pathname) ? "app" : "other";
    } catch (error) {
      /* not a URL */
    }
    return "other";
  }
  function codeOf(error, message) {
    const name = (error && error.name) || "";
    const text = String((error && error.message) || message || "");
    if (name === "AbortError") return "abort_error";
    if (name === "SecurityError") return "security_error";
    if (/Failed to fetch|NetworkError|Load failed|network/i.test(text)) return "network_error";
    return (
      { TypeError: "type_error", ReferenceError: "reference_error", SyntaxError: "syntax_error", RangeError: "range_error" }[name] ||
      (/^(Uncaught )?(Type|Reference|Syntax|Range)Error/.exec(text) ? text.match(/(Type|Reference|Syntax|Range)Error/)[1].toLowerCase() + "_error" : "other_error")
    );
  }
  const RESOURCE = { img: "image", image: "image", video: "video", source: "video", audio: "audio", script: "script", link: "stylesheet" };
  function reportError(kind, code, origin) {
    if (errors >= MAX_ERRORS) return;
    once(`error:${kind}:${code}:${origin}`, () => {
      errors += 1;
      track("error", { kind, code, origin });
    });
  }

  // the five campaign parameters, cleaned; every other URL parameter is
  // ignored (an id in a link, an email in a newsletter's query string...)
  const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  function readUtm() {
    const out = {};
    UTM_KEYS.forEach((key) => {
      const raw = params.get(key);
      if (!raw) return;
      const value = raw.trim().toLowerCase().replace(/\s+/g, "-").slice(0, 40);
      // a value that looks like an address or carries an @ is not a tag
      if (/@|^https?:|\/\//.test(value)) return;
      if (/^[a-z0-9][a-z0-9_.+-]{0,39}$/.test(value)) out[key] = value;
    });
    return out;
  }

  if (adapter) {
    addEventListener("error", (event) => {
      const target = event.target;
      // a failed image, video or script: its type and whose it is
      if (target && target !== window && target.tagName) {
        const url = target.currentSrc || target.src || target.href;
        reportError("resource", RESOURCE[target.tagName.toLowerCase()] || "other_resource", originOf(url));
      } else {
        reportError("js", codeOf(event.error, event.message), originOf(event.filename));
      }
    }, true);
    addEventListener("unhandledrejection", (event) => {
      const reason = event.reason;
      // a rejected promise has no file: "app" when it comes from our code is
      // not knowable without its stack, so it stays "other" unless the stack
      // shows one of our files
      const stack = reason && reason.stack ? String(reason.stack) : "";
      const origin = OWN.test(stack) && stack.includes(location.origin) ? "app" : "other";
      reportError("promise", codeOf(reason), origin);
    });

    const pageView = () =>
      track("page_view", {
        path: location.pathname || "/",
        referrer_host: referrerHost(),
        device: device(),
        reduced_motion: matchMedia("(prefers-reduced-motion: reduce)").matches,
        ...readUtm(),
      });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", pageView, { once: true });
    else pageView();
  }

  window.LuciAnalytics = {
    version: TAXONOMY_VERSION,
    enabled: !!adapter,
    mode,
    track,
    once,
    log,
    EVENTS,
  };
})();
