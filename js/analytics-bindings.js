"use strict";

// What articolo.html measures, wired from outside the visualizations: the
// facade, the timeline, the treemap and the catalog are only listened to
// (delegated events, the data d3 already binds to its shapes), never
// changed. The poll and the contributions report their own steps from
// js/participation.js. The events and their properties are in
// js/analytics.js (EVENTS) and docs/analytics.md.
//
// Only what a reader does on purpose counts as an interaction: the years
// the scrolling walk, the autoplay or the 1973/1999 switch-offs set on
// their own are never reported, only years picked with a control.

(function () {
  const A = window.LuciAnalytics;
  if (!A || !A.enabled) return;
  const { track, once } = A;

  const toId = (value) =>
    String(value || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\.[a-z0-9]+$/, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);

  /// Sections: reached, and how long on screen and actively read ///

  // A section is the one under the middle of the window (as for the
  // facade's zones in js/article.js). It counts as reached after a second
  // there, so jumping through the page with the menu (or its smooth
  // scroll) doesn't reach everything in between.
  const REACH_MS = 1000;
  // Two clocks per section, both stopped while the page is hidden:
  //   visible -- the section is on screen, whatever the reader does;
  //   active  -- also stops after IDLE_MS with no scrolling, pointer, key
  //              or touch (the reader has probably left the screen); what
  //              came before is counted up to that limit. While a photo is
  //              open in the lightbox or a video started by the reader is
  //              playing, looking without moving is normal: the limit is
  //              then IDLE_ATTENTIVE_MS.
  const IDLE_MS = 60000;
  const IDLE_ATTENTIVE_MS = 180000;
  const FLUSH_MIN_S = 2;

  const sections = Array.from(document.querySelectorAll("[data-analytics-section]"));
  const visibleTotals = new Map(); // section -> ms not yet sent
  const activeTotals = new Map();
  let current = null;
  let since = performance.now();
  let lastActivity = performance.now();
  let idle = false;
  // our own copy: when "visibilitychange" arrives the page is already
  // hidden, and the time up to that moment must still count
  let visible = document.visibilityState === "visible";
  let reachTimer = null;

  const add = (map, ms) => {
    if (ms > 0) map.set(current, (map.get(current) || 0) + ms);
  };

  // add the time since the last change to the current section; active
  // time only up to activeUntil (when the reader went idle)
  function settle(activeUntil = Infinity) {
    const now = performance.now();
    if (current && visible) {
      add(visibleTotals, now - since);
      if (!idle) add(activeTotals, Math.min(now, activeUntil) - since);
    }
    since = now;
  }

  // Gone idle? Checked whenever something happens (a gesture, a section
  // change, a flush) and not only by the timer below, which browsers slow
  // down in background tabs: a reader coming back after five still
  // minutes must not find them counted as active.
  function checkIdle() {
    const limit = attentive() ? IDLE_ATTENTIVE_MS : IDLE_MS;
    if (!idle && performance.now() - lastActivity > limit) {
      settle(lastActivity + limit);
      idle = true;
    }
  }

  function setCurrent(section) {
    if (section === current) return;
    checkIdle();
    settle();
    current = section;
    clearTimeout(reachTimer);
    if (section) {
      reachTimer = setTimeout(() => once(`section:${section}`, () => track("section_view", { section })), REACH_MS);
    }
  }

  function updateCurrent() {
    const middle = innerHeight / 2;
    const hit = sections.find((el) => {
      const r = el.getBoundingClientRect();
      return r.top <= middle && r.bottom > middle;
    });
    setCurrent(hit ? hit.dataset.analyticsSection : null);
  }

  // the observer only says when to look again: no work while scrolling
  // inside one section
  const observer = new IntersectionObserver(updateCurrent, { rootMargin: "-50% 0px -50% 0px" });
  sections.forEach((el) => observer.observe(el));
  addEventListener("load", updateCurrent);

  // attention without movement: a photo open, a video the reader started
  const lightboxEl = document.getElementById("lightbox");
  let userVideosPlaying = 0;
  const attentive = () => (lightboxEl && lightboxEl.open) || userVideosPlaying > 0;

  // activity: a timestamp and a comparison, whatever the event rate
  const markActive = () => {
    checkIdle();
    if (idle) {
      settle(); // the idle stretch still counts as visible
      idle = false;
    }
    lastActivity = performance.now();
  };
  ["scroll", "wheel", "pointerdown", "pointermove", "keydown", "touchstart"].forEach((type) =>
    addEventListener(type, markActive, { passive: true, capture: true })
  );
  setInterval(checkIdle, 5000);

  const bucket = (s) => (s < 10 ? "0-10s" : s < 30 ? "10-30s" : s < 60 ? "30-60s" : s < 180 ? "1-3m" : s < 600 ? "3-10m" : "10m+");

  // sent when the page is hidden or left (and on the debug panel's
  // "flush"): one event per section with the seconds gathered since the
  // last time, so a visit in several pieces sends several pieces
  function flush() {
    checkIdle();
    settle();
    visibleTotals.forEach((ms, section) => {
      const visible_s = Math.round(ms / 1000);
      if (visible_s < FLUSH_MIN_S) return;
      const active_s = Math.min(visible_s, Math.round((activeTotals.get(section) || 0) / 1000));
      track("section_time", { section, active_s, visible_s, bucket: bucket(active_s) });
      visibleTotals.delete(section);
      activeTotals.delete(section);
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flush(); // still counting up to now
      visible = false;
    } else {
      // coming back to the tab is a gesture of its own
      visible = true;
      idle = false;
      since = lastActivity = performance.now();
    }
  });
  addEventListener("pagehide", flush);
  document.addEventListener("analytics:flush", flush);

  /// Years picked on purpose ///

  // only when the control is let go, not at every step of a drag; each
  // year once per visit ("anni esplorati")
  const yearPicked = (year, control) => {
    if (!Number.isInteger(year)) return;
    once(`year:${year}`, () => track("year_select", { year, control }));
  };

  const dockRange = document.getElementById("dock-range");
  if (dockRange) dockRange.addEventListener("change", () => yearPicked(+dockRange.value, "dock_range"));

  const timelineYear = document.getElementById("timeline-year");
  if (timelineYear) timelineYear.addEventListener("change", () => yearPicked(+timelineYear.value, "timeline"));

  // the d3 slider in the dock: once released, the year under its handle,
  // read from where the handle sits between the axis's first and last
  // labelled ticks (the year readout fades in late, so it can't be read)
  const dockSlider = document.getElementById("slider");
  function dockSliderYear() {
    const handle = dockSlider.querySelector(".parameter-value");
    const ticks = Array.from(dockSlider.querySelectorAll(".axis .tick"));
    if (!handle || ticks.length < 2) return null;
    const x = (el) => {
      const m = el.transform.baseVal.consolidate();
      return m ? m.matrix.e : 0;
    };
    const [a, b] = [ticks[0], ticks[ticks.length - 1]];
    const [ya, yb] = [parseInt(a.textContent, 10), parseInt(b.textContent, 10)];
    if (!ya || !yb || x(b) === x(a)) return null;
    return Math.round(ya + ((x(handle) - x(a)) * (yb - ya)) / (x(b) - x(a)));
  }
  if (dockSlider) {
    // the drag can end outside the slider; a click on the track may still
    // be gliding the handle there, hence the short wait
    let pressed = false;
    dockSlider.addEventListener("pointerdown", () => (pressed = true));
    addEventListener("pointerup", () => {
      if (!pressed) return;
      pressed = false;
      setTimeout(() => yearPicked(dockSliderYear(), "dock"), 350);
    });
  }

  /// Signs looked at: the timeline, the catalog, the treemap ///

  // a hover that lasts (not a pointer passing over), or a tap; each sign
  // once per view per visit
  const DWELL_MS = 600;
  function signUnder(target) {
    const band = target.closest && target.closest("#timelineSvg .timeBand");
    if (band && band.__data__) return { sign: band.__data__.logoName, view: "timeline", el: band };
    const tile = target.closest && target.closest(".logo-tile[data-sign]");
    if (tile) return { sign: tile.dataset.sign, view: "catalog", el: tile };
    const leaf = target.closest && target.closest("#treemap rect.tm-leaf");
    if (leaf && leaf.__data__ && leaf.__data__.logo) return { sign: leaf.__data__.logo.logoName, view: "treemap", el: leaf };
    return null;
  }
  const inspected = ({ sign, view }) => {
    const id = toId(sign);
    if (id) once(`sign:${view}:${id}`, () => track("sign_inspect", { sign: id, view }));
  };

  let dwell = null;
  document.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "mouse") return;
    const hit = signUnder(event.target);
    if (!hit || (dwell && dwell.el === hit.el)) return;
    if (dwell) clearTimeout(dwell.timer);
    dwell = { el: hit.el, timer: setTimeout(() => inspected(hit), DWELL_MS) };
  });
  document.addEventListener("pointerout", (event) => {
    if (!dwell || event.pointerType !== "mouse") return;
    if (dwell.el.contains(event.relatedTarget)) return;
    clearTimeout(dwell.timer);
    dwell = null;
  });
  document.addEventListener("pointerup", (event) => {
    if (event.pointerType === "mouse") return;
    const hit = signUnder(event.target);
    if (hit) inspected(hit);
  });

  /// Photos opened ///

  // where it was opened from, set before js/article.js opens the lightbox
  let openedFrom = null;
  const galleryOf = (item) => (item.closest("#gallery-strip") ? "strip" : "archive");
  document.addEventListener(
    "click",
    (event) => {
      const item = event.target.closest && event.target.closest(".gallery__item");
      if (item) openedFrom = galleryOf(item);
    },
    true
  );
  document.addEventListener(
    "keydown",
    (event) => {
      const item = (event.key === "Enter" || event.key === " ") && event.target.closest && event.target.closest(".gallery__item");
      if (item) openedFrom = galleryOf(item);
    },
    true
  );
  const lightbox = document.getElementById("lightbox");
  const lightboxImg = lightbox && lightbox.querySelector("img");
  if (lightboxImg) {
    // every photo the lightbox shows: opened from a gallery, or reached
    // with its arrows ("browse")
    new MutationObserver(() => {
      const photo = toId(lightboxImg.getAttribute("src").split("/").pop());
      const from = openedFrom || "browse";
      openedFrom = null;
      if (photo) once(`photo:${photo}`, () => track("photo_open", { photo, from }));
    }).observe(lightboxImg, { attributes: true, attributeFilter: ["src"] });
  }

  /// Video: play, quarters, end ///

  // for any <video data-analytics-video="id"> (the MM video, once it is on
  // the page); the facade's own background video is automatic and left out
  // A play counts as the reader's ("user") only if they pressed, tapped
  // or used a key on the video itself just before; anything else -- the
  // autoplay attribute, a script starting it on scroll -- is "autoplay".
  // (navigator.userActivation would also say yes after any click elsewhere
  // on the page, so it isn't used.)
  const GESTURE_MS = 1500;
  function watchVideo(video) {
    const id = toId(video.dataset.analyticsVideo);
    if (!id) return;
    let gestureAt = -Infinity;
    let trigger = "autoplay";
    let playing = false;
    const gesture = () => (gestureAt = performance.now());
    video.addEventListener("pointerdown", gesture);
    video.addEventListener("keydown", gesture);
    const stopped = () => {
      if (playing && trigger === "user") userVideosPlaying -= 1;
      playing = false;
    };
    video.addEventListener("play", () => {
      stopped();
      trigger = performance.now() - gestureAt < GESTURE_MS ? "user" : "autoplay";
      playing = true;
      if (trigger === "user") userVideosPlaying += 1;
      once(`video:${id}:play:${trigger}`, () => track("video_play", { video: id, trigger }));
    });
    ["pause", "ended"].forEach((type) => video.addEventListener(type, stopped));
    // timeupdate comes a few times a second: compared, never stored
    video.addEventListener("timeupdate", () => {
      if (!video.duration) return;
      const pct = (video.currentTime / video.duration) * 100;
      [25, 50, 75].forEach((step) => {
        if (pct >= step) once(`video:${id}:${step}:${trigger}`, () => track("video_progress", { video: id, percent: step, trigger }));
      });
    });
    video.addEventListener("ended", () => once(`video:${id}:end:${trigger}`, () => track("video_complete", { video: id, trigger })));
  }
  document.querySelectorAll("video[data-analytics-video]").forEach(watchVideo);
  // for a video put on the page later (an embed, a player built by script)
  A.watchVideo = watchVideo;

  /// Navigation, links out, notices ///

  document.addEventListener("click", (event) => {
    const a = event.target.closest && event.target.closest("a[href]");
    if (!a) return;
    if (a.dataset.legal) return track("notice_open", { doc: a.dataset.legal });
    const href = a.getAttribute("href");
    if (href.startsWith("#")) {
      const menu = a.closest(".scroll-cue")
        ? "scroll_cue"
        : a.classList.contains("topbar__brand")
          ? "brand"
          : a.closest("#sections-menu")
            ? "sections_menu"
            : a.closest("#partecipa-menu")
              ? "partecipa_menu"
              : a.closest(".topbar__nav")
                ? "topbar"
                : null;
      const target = toId(href.slice(1));
      if (menu && target) track("nav_click", { target, menu });
      return;
    }
    if (a.host && a.host !== location.host) track("outbound_click", { host: a.hostname.toLowerCase() });
  });

  /// Development: the sections the page declares ///

  if (A.mode === "dev" && !sections.length) console.warn("[analytics] nessuna [data-analytics-section] nella pagina");
})();
