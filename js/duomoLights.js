"use strict";

// Offline render of the storyboard (index.html?render, driven frame by frame
// by render/render.mjs): the page shows only the viz, fills the window, and
// takes its clock from the (faked, paused) performance.now() instead of the
// song, so every frame lands exactly on time however slow it is to draw.
// ?from=<seconds> starts the storyboard part-way through; ?fit=width shows
// the viz at the window's full width instead of its full height (see
// body.render-fit in style.css).
// ?render and its options exist only on a local machine (js/environment.js):
// a published page ignores them
const RENDER_PARAMS = window.LuciEnv ? window.LuciEnv.params : new URLSearchParams();
const RENDER = RENDER_PARAMS.has("render");
const RENDER_FROM = +RENDER_PARAMS.get("from") || 0;
if (RENDER) document.body.classList.add("render-mode");
if (RENDER && RENDER_PARAMS.get("fit") === "width") document.body.classList.add("render-fit");
// ?vertical: the 9:16 cut for social (see body.render-vertical in style.css)
if (RENDER && RENDER_PARAMS.has("vertical")) document.body.classList.add("render-vertical");

// scrollama drives the old page's #scrolly steps; articolo.html drives the
// year itself and doesn't load the library
const scroller = typeof scrollama === "function" ? scrollama() : null;

/// SVG ///
const margin = { left: 50, right: 50 };
const width = 960 - margin.left - margin.right;

const YEAR_START = 1945;
const YEAR_END = 1999;
const YEAR_SPAN = YEAR_END - YEAR_START;

// CSV logoName and SVG data-logo values are matched as free text, so both
// sides are normalized the same way before being compared or used as a Map key.
function normalizeLogoKey(value) {
  return (value || "").trim().toLowerCase();
}

// Rows of logos.csv drawn on the facade that aren't signs (a screen, the
// 1990 scaffolding): kept on the facade, left out of every count and chart.
const NOT_SIGNS = new Set(["leftscreen", "copertura1990"]);
function isSign(d) {
  return !NOT_SIGNS.has(normalizeLogoKey(d.logoName));
}

/// Glow and dimming as SVG filters ///

// Every glow and dimming on the page's drawings is an SVG <filter>,
// referenced with filter: url(#id). It was CSS filter functions
// (drop-shadow, brightness, grayscale) on elements inside the SVGs, which
// WebKit -- Safari, and every browser on iPhone -- doesn't draw at all: no
// glow, no dimmed painted signs, no 1973/1999 switch-off on phones. The
// filters below rebuild the same effects, the same way on every browser:
// a CSS drop-shadow(0 0 R color) is an feDropShadow with stdDeviation R
// (Filter Effects defines it so, and Chrome's pixels match it exactly; a
// first version used R/2, half as wide a halo), chained in the same order
// as CSS chains them, each one over the result of the last.
//
// Cost: a filter is computed again whenever what it filters is repainted,
// and setting a filter again (even the same one) makes the browser redo
// it. Each element gets its filter once (setSvgFilter skips a value it
// already has), and each definition is made once (svgFilter caches it by
// id). A test that re-set every glow on every DOM change ran at 4-13 fps
// on an iPhone; set once, ~30 fps, the same as with no glow at all.

// [CSS blur radius, opacity], as the CSS rules had them
const GLOW_LAYERS = {
  // the facade's signs: a crisp core, then three wider, fainter halos
  facade: [[0.2, 1], [1.5, 0.75], [3.5, 0.5], [7, 0.28]],
  // the logo wall's tiles and the round timeline: two layers, cheap at
  // their numbers (hundreds of tiles and arcs)
  catalog: [[1, 1], [3, 1]],
  // a sign on its own between two chapters (.logo-figure)
  figure: [[0.4, 1], [3, 0.75], [8, 0.45]],
};

const SVG_NS = "http://www.w3.org/2000/svg";
let svgFilterDefs = null;
const svgFilters = new Map(); // id -> <filter>

// One hidden <svg> holds every definition; url(#id) reaches it from any
// SVG of the page. Not display:none (some browsers then drop what it holds).
function filterDefs() {
  if (!svgFilterDefs) {
    const host = document.createElementNS(SVG_NS, "svg");
    host.setAttribute("width", "0");
    host.setAttribute("height", "0");
    host.setAttribute("aria-hidden", "true");
    host.setAttribute("focusable", "false");
    host.style.position = "absolute";
    host.style.overflow = "hidden";
    svgFilterDefs = document.createElementNS(SVG_NS, "defs");
    host.appendChild(svgFilterDefs);
    document.body.appendChild(host);
  }
  return svgFilterDefs;
}

// The filter with this id, made by build(filter) the first time only;
// returns its url(). region: { x, y, width, height } in the user space of
// the element it will filter (filterUnits userSpaceOnUse), or in fractions
// of that element's bounding box (objectBoundingBox, with units: "box"),
// or none for the default (10% around the box). Given again with another
// region, only the region changes.
function svgFilter(id, build, region) {
  let filter = svgFilters.get(id);
  if (!filter) {
    filter = document.createElementNS(SVG_NS, "filter");
    filter.id = id;
    // what CSS filters work in; SVG's default (linearRGB) would leave the
    // dimmed whites looking half lit
    filter.setAttribute("color-interpolation-filters", "sRGB");
    build(filter);
    filterDefs().appendChild(filter);
    svgFilters.set(id, filter);
  }
  if (region) {
    filter.setAttribute("filterUnits", region.units === "box" ? "objectBoundingBox" : "userSpaceOnUse");
    ["x", "y", "width", "height"].forEach((k) => {
      const v = String(region[k]);
      if (filter.getAttribute(k) !== v) filter.setAttribute(k, v);
    });
  }
  return `url("#${id}")`;
}

// The filter property, written only when it changes
function setSvgFilter(el, value) {
  if (el.style.getPropertyValue("filter") !== value) {
    if (value) el.style.setProperty("filter", value);
    else el.style.removeProperty("filter");
  }
}

// The layers' drop shadows, each over the last's result. color null: each
// shadow in the colour of what it's under (for shapes drawn in their glow
// colour, like the timeline's arcs: then one definition serves them all).
function appendShadows(filter, layers, color) {
  let input = "SourceGraphic";
  layers.forEach(([radius, opacity], k) => {
    const result = "glow" + k;
    if (color) {
      const s = document.createElementNS(SVG_NS, "feDropShadow");
      s.setAttribute("in", input);
      s.setAttribute("dx", "0");
      s.setAttribute("dy", "0");
      s.setAttribute("stdDeviation", radius);
      s.setAttribute("flood-color", color);
      s.setAttribute("flood-opacity", opacity);
      s.setAttribute("result", result);
      filter.appendChild(s);
    } else {
      // the input blurred under itself: its own colours as the shadow's
      const blur = document.createElementNS(SVG_NS, "feGaussianBlur");
      blur.setAttribute("in", input);
      blur.setAttribute("stdDeviation", radius);
      blur.setAttribute("result", result + "b");
      filter.appendChild(blur);
      let shadow = result + "b";
      if (opacity !== 1) {
        const fade = document.createElementNS(SVG_NS, "feComponentTransfer");
        fade.setAttribute("in", shadow);
        fade.setAttribute("result", result + "f");
        const a = document.createElementNS(SVG_NS, "feFuncA");
        a.setAttribute("type", "linear");
        a.setAttribute("slope", opacity);
        fade.appendChild(a);
        filter.appendChild(fade);
        shadow = result + "f";
      }
      const merge = document.createElementNS(SVG_NS, "feMerge");
      merge.setAttribute("result", result);
      [shadow, input].forEach((name) => {
        const node = document.createElementNS(SVG_NS, "feMergeNode");
        node.setAttribute("in", name);
        merge.appendChild(node);
      });
      filter.appendChild(merge);
    }
    input = result;
  });
}

// How far the layers' glow reaches beyond the shape, in its units: three
// standard deviations of the chained blurs (each layer's radius is its
// standard deviation), and a unit to spare
function glowReach(layers) {
  return Math.ceil(3 * Math.sqrt(layers.reduce((s, [r]) => s + r ** 2, 0)) + 1);
}

// A glow unit's own filter: its --glow-color, the layers of where it is
// shown, and a region fitted to its own box (in its own units) plus the
// glow's reach -- no buffer larger than it needs, and no halo clipped on a
// thin shape (a percentage of a 1-unit-tall tube would be nothing). The
// same unit cloned (logo wall, figures) has the same box: one definition.
const glowIds = new Map();
function glowFilterUrl(unit, kind, box = unit.getBBox()) {
  const layers = GLOW_LAYERS[kind];
  const color = unit.style.getPropertyValue("--glow-color").trim() || "#fff";
  const reach = glowReach(layers);
  const r = (v) => Math.round(v * 10) / 10;
  const region = box.width || box.height
    ? { x: r(box.x - reach), y: r(box.y - reach), width: r(box.width + 2 * reach), height: r(box.height + 2 * reach) }
    : null;
  const key = `${kind}|${color}|${region ? Object.values(region).join(",") : "box"}`;
  if (!glowIds.has(key)) glowIds.set(key, `glow-${kind}-${glowIds.size}`);
  return svgFilter(glowIds.get(key), (f) => appendShadows(f, layers, color), region);
}

// The painted (not neon) signs, lit only by the street: brightness(0.55)
// saturate(0.85), in that order
function unlitFilterUrl() {
  return svgFilter("sign-unlit", (f) => {
    const dim = document.createElementNS(SVG_NS, "feComponentTransfer");
    ["R", "G", "B"].forEach((ch) => {
      const fn = document.createElementNS(SVG_NS, "feFunc" + ch);
      fn.setAttribute("type", "linear");
      fn.setAttribute("slope", "0.55");
      dim.appendChild(fn);
    });
    const sat = document.createElementNS(SVG_NS, "feColorMatrix");
    sat.setAttribute("type", "saturate");
    sat.setAttribute("values", "0.85");
    f.append(dim, sat);
  });
}

// A clone of facade signs (logo wall, figures) loses the facade's own
// filters before it's made unique: uniquifyIds would otherwise copy each
// filter it points at into the clone. The clone's units then get the
// filters of where they're shown, set from the facade's units (same order,
// same boxes, and the facade's ones are laid out).
function stripSvgFilters(clone) {
  [clone, ...clone.querySelectorAll("*")].forEach((el) => el.style && el.style.removeProperty("filter"));
}
function glowClone(clone, source, kind) {
  const from = source.classList.contains("glow-unit") ? [source] : [];
  const to = clone.classList.contains("glow-unit") ? [clone] : [];
  from.push(...source.querySelectorAll(".glow-unit"));
  to.push(...clone.querySelectorAll(".glow-unit"));
  to.forEach((unit, i) => from[i] && setSvgFilter(unit, glowFilterUrl(unit, kind, from[i].getBBox())));
}

// Timeline generator set-up
const timeline = d3
  .timeline()
  .size([YEAR_SPAN, 200])
  .bandStart(function (d) {
    return d.logoStart;
  })
  .bandEnd(function (d) {
    return d.logoEnd;
  })
  .dateFormat(function (d) {
    return parseInt(d);
  })
  .padding(5)
  .extent([YEAR_START, YEAR_END]);

let groups;

// Versioned addresses for the data and SVGs this file loads. Locally both
// logos.csv and the facade SVG get edited directly on disk as new logos are
// drawn, so every load fetches them fresh (?t=now). A published build
// stamps <html data-asset-version="..."> (scripts/build.py): the address
// then changes only when the files do, and browsers can keep them cached
// between visits instead of downloading ~15 MB again every time.
const ASSET_VERSION = document.documentElement.dataset.assetVersion;
const CACHE_BUST = ASSET_VERSION ? "?v=" + ASSET_VERSION : "?t=" + Date.now();

// logos.csv, fetched once for the whole page (js/article.js reads it too)
const LOGOS_CSV = d3.csv("logos.csv" + CACHE_BUST, type);

LOGOS_CSV.then(function (data) {
  const dataset = data;

  /// Date slider set-up
  const slider = d3
    .sliderHorizontal()
    .min(YEAR_START)
    .max(YEAR_END)
    .step(1)
    .width(width)
    .tickFormat(d3.format(""))
    .displayValue(false)
    .on("onchange", (val) => {
      currentYear = val;
      updateProspetto(val);
      radialTimeline();
    });

  // Appending date slider
  d3.select("#slider")
    .append("svg")
    .attr("class", "slider-svg")
    .attr("width", 1000)
    .attr("height", 100)
    .append("g")
    .attr("transform", "translate(30,30)")
    .call(slider);

  d3.select("#slider").selectAll(".tick").select("line").attr("y2", "4");
  d3.select("#slider").selectAll(".tick").select("text").attr("y", "16");

  let moving = false;
  const playButton = d3.select("#play-button");
  // The storyboard (song, titles, credits, karaoke) runs only on the video
  // page (index.html, its Play button) and when rendering it; articolo.html
  // shows the facade alone, so it skips those files (~0.3 MB) and the probe.
  const HAS_SEQUENCE = RENDER || !playButton.empty();
  const song = document.getElementById("song");
  // The scrub bar can only seek the song if the server answers byte-range
  // requests -- python3 -m http.server doesn't, and the bar then snaps back
  // on release. Ask for two bytes once and say so loudly if they come back
  // as the whole file (aborted as soon as the headers are in).
  if (HAS_SEQUENCE && !RENDER) {
    const probe = new AbortController();
    fetch(song.currentSrc || song.src, { headers: { Range: "bytes=0-1" }, signal: probe.signal })
      .then((response) => {
        probe.abort();
        if (response.status !== 206) {
          console.warn(
            "[duomoLights] this server ignores Range requests, so the scrub bar can't seek " +
              "the song -- serve the project with `python3 serve.py <port>` instead of " +
              "`python3 -m http.server`."
          );
        }
      })
      .catch(() => {});
  }
  const karaoke = setUpKaraoke(song, HAS_SEQUENCE);
  const piazzaPlate = document.getElementById("piazza-plate");
  // render mode's stand-in for the crowd video (see renderPiazzaCanvas)
  const PIAZZA_VIDEO_FPS = 30;
  const PIAZZA_FRAMES_DIR = "render/out/piazza_frames/";
  let piazzaFrames = [];
  const piazzaVideo = RENDER ? renderPiazzaCanvas() : document.getElementById("piazza-bg");
  // Street starts empty (the plate, no people/cars) and only cuts over to
  // the looping crowd video once a year is actually on screen -- driven
  // from updateProspetto() below so it switches in lockstep with 1945's
  // audio-synced entrance (and with scrollama's idle preview), never on
  // its own timer.
  let crowdVisible = false;
  // render mode has a canvas instead of the video, drawn per frame as if it
  // had been playing since this moment (see syncRenderVideo)
  let crowdShownAt = null;
  function setCrowdVisible(visible) {
    if (visible === crowdVisible) return;
    crowdVisible = visible;
    if (visible) {
      piazzaPlate.style.display = "none";
      piazzaVideo.style.display = "block";
      if (RENDER) {
        crowdShownAt = performance.now();
      } else {
        piazzaVideo.currentTime = 0;
        piazzaVideo.play();
      }
    } else {
      if (!RENDER) piazzaVideo.pause();
      piazzaVideo.style.display = "none";
      piazzaPlate.style.display = "block";
    }
  }
  // Filled in once the facade SVG loads (see buildLogoAccentColorMap below);
  // the round timeline's first paint happens before that, so every arc
  // falls back to the muted base color until the real ones are ready.
  let logoAccentColor = new Map();
  const startYear = YEAR_START;
  const endYear = 2000; // one year past the data extent, matches the original animation range
  // null = nothing shown yet (just the facade video with its crowd) -- the
  // state before 1945's first appearance, both on initial load and during
  // the pre-roll below.
  let currentYear = null;

  // Two fixed landmarks in the audio track drive every other year's timing:
  // 1945 (the first year) at 0:20.3 and 2000 (the last year) at 3:00. The
  // per-year step is whatever makes those two exact -- nothing shows
  // before 1945, and 2000 holds from 3:00 on. These are when each year
  // visibly *starts* -- its signs' fade-in, the crowd video and its caption
  // all begin right on the mark.
  const YEAR_1945_AUDIO_SEC = 20.3;
  const YEAR_2000_AUDIO_SEC = 3 * 60;
  const YEAR_STEP_SEC =
    (YEAR_2000_AUDIO_SEC - YEAR_1945_AUDIO_SEC) / (endYear - startYear);

  // The year on screen is read straight off the song's position (see
  // seqFrame below) instead of counted by timers: a timer started on the
  // key press runs ahead of audio that takes a moment to actually start,
  // and setInterval drifts further over 3 minutes -- deriving it from
  // currentTime keeps every year frame-locked to the track, through
  // pauses and seeks too.
  function yearAtAudioTime(t) {
    if (t < YEAR_1945_AUDIO_SEC) return null;
    return Math.min(endYear, startYear + Math.floor((t - YEAR_1945_AUDIO_SEC) / YEAR_STEP_SEC));
  }

  const mapStart = new Map();
  const mapEnd = new Map();

  dataset.forEach(function (d) {
    const key = normalizeLogoKey(d.logoName);
    mapStart.set(key, +d.logoStart);
    mapEnd.set(key, +d.logoEnd);
  });

  function togglePlay() {
    if (playButton.text() == "Pause") {
      moving = false;
      playButton.text("Play");
      song.pause();
    } else {
      moving = true;
      playButton.text("Pause");
      // Scrollama's own preview (see handleStepEnter) may already have set
      // a year while idle, with the audio still untouched -- audio at 0:00
      // means this press is a genuinely fresh start (or a replay after a
      // full cycle), so re-hide everything and wait out the pre-roll again
      // rather than trusting whatever year is currently on screen.
      if (song.currentTime === 0 && currentYear !== null) {
        currentYear = null;
        updateProspetto(currentYear);
        radialTimeline();
      }
      if (song.currentTime === 0) startSequence();
      // the track (3:10.7) ends before the storyboard does (3:20) -- resuming
      // in that tail must not restart it from the top.
      if (!seqInTail) song.play();
    }
  }

  // Storyboard for the recorded video, timed on the song's clock (seconds):
  // pure black for a moment, quickly giving way to the purple-to-black
  // gradient, which holds until 0:12 (with the MM title card fully shown
  // 0:02.5-0:06), fading to the
  // bare street plate by 0:15; the usual year sequence (1945 lands at
  // 0:20.3, 2000 at 3:00) held on 2000 until it fades back to black over
  // 3:02-3:05; black with the end credits rolling until 3:18.5, then black
  // until 3:20, when it stops.
  // "Black" is #seq-black, covering only the viz area, never the page.
  const SEQ_FADE_IN_START = 12;
  const SEQ_FADE_IN_END = 15;
  const SEQ_FADE_OUT_START = 3 * 60 + 2;
  const SEQ_FADE_OUT_END = 3 * 60 + 5;
  const SEQ_END = 3 * 60 + 20;
  // The very first frames are true black: the gradient shows through it
  // over this long from 0:00.
  const SEQ_DEEP_BLACK_FADE = 0.8;
  // The song-title signs go out over this long as the street comes in.
  const SEQ_CARD_EASE = 0.5;
  // The MM card and the title sign are fully shown over their windows
  // (seconds), slowly easing in before the start and out after the end.
  const SEQ_TITLE_FADE = 1.2;
  const SEQ_TITLE_WINDOWS = [[2.5, 6]];
  // The song-title signs (svg/title_neons.svg) light up one by one, in a
  // shuffled order, on the black screen behind the MM card: the first as
  // the card is fully shown, the last at SEQ_NEON_LAST,
  // evenly spaced, each with the facade signs' 0.35s fade-in. All go out
  // together over SEQ_CARD_EASE from SEQ_FADE_IN_START, as the street
  // starts to show through.
  const SEQ_NEON_FIRST = SEQ_TITLE_WINDOWS[0][0];
  const SEQ_NEON_LAST = SEQ_FADE_IN_START - 1;
  const SEQ_NEON_FADE = 0.35;
  // The "Milan me bel belèe" title sign (svg/title_card.svg) takes the
  // centre in front of them: fully shown from 2s after the MM card starts
  // to go until 1.5s before the street starts fading in, easing like the
  // MM card (the two cross briefly while one goes and the other comes).
  const SEQ_TITLE_CARD_WINDOWS = [[SEQ_TITLE_WINDOWS[0][1] + 2, SEQ_FADE_IN_START - 1.5]];
  // Before any year is on screen, the year caption's slot names the place
  // instead -- from a second into the street fading in until shortly before
  // 1945 takes the slot over (fading out by then, so 1945 arrives on a
  // blank caption, see fadeTextTo).
  const SEQ_PLACE_CAPTION = "Piazza del Duomo, Milano";
  const SEQ_PLACE_FROM = SEQ_FADE_IN_START + 1;
  const SEQ_PLACE_UNTIL = 19.8;
  const yearDisplay = document.getElementById("year-display");
  // End credits roll up the black screen at a steady pace: their top edge
  // enters from the bottom once the scene has gone fully black, and their
  // bottom edge leaves the top 1.5s before the end.
  const SEQ_CREDITS_FROM = SEQ_FADE_OUT_END;
  const SEQ_CREDITS_UNTIL = SEQ_END - 1.5;
  const seqCredits = document.getElementById("seq-credits");
  let seqCreditsSvg = null;
  let seqPlaceShown = false;
  const seqBlack = document.getElementById("seq-black");
  const seqTitle = document.getElementById("seq-title");
  const seqTitleCard = document.getElementById("seq-title-card");
  const seqTitles = document.getElementById("seq-titles");
  let seqNeons = [];
  const seqTimer = document.getElementById("seq-timer");
  const seqScrub = document.getElementById("seq-scrub");
  seqScrub.max = SEQ_END;
  let seqClock = 0;
  let seqStarted = false;
  let seqEnded = false;
  // past the song's end (3:10.7 -> 3:20) there's no audio clock to read,
  // so the sequence runs on frame time there instead.
  let seqInTail = false;
  let seqLastFrame = null;
  let seqScrubbing = false;
  // a seek in flight: until the audio lands there, its currentTime may
  // still read the old spot, which would snap everything straight back.
  let seqSeekTarget = null;

  function seqBlackOpacity(t) {
    if (t < SEQ_FADE_IN_START) return 1;
    if (t < SEQ_FADE_IN_END)
      return 1 - (t - SEQ_FADE_IN_START) / (SEQ_FADE_IN_END - SEQ_FADE_IN_START);
    if (t < SEQ_FADE_OUT_START) return 0;
    if (t < SEQ_FADE_OUT_END)
      return (t - SEQ_FADE_OUT_START) / (SEQ_FADE_OUT_END - SEQ_FADE_OUT_START);
    return 1;
  }

  function easeInOut(x) {
    const c = Math.min(1, Math.max(0, x));
    return c * c * (3 - 2 * c);
  }

  function seqTitleOpacity(t, windows = SEQ_TITLE_WINDOWS) {
    for (const [from, to] of windows) {
      if (t >= from - SEQ_TITLE_FADE && t < to + SEQ_TITLE_FADE) {
        return Math.min(
          easeInOut((t - from + SEQ_TITLE_FADE) / SEQ_TITLE_FADE),
          1 - easeInOut((t - to) / SEQ_TITLE_FADE)
        );
      }
    }
    return 0;
  }

  function seqNeonOpacity(t, index) {
    const every = seqNeons.length > 1 ? (SEQ_NEON_LAST - SEQ_NEON_FIRST) / (seqNeons.length - 1) : 0;
    const on = SEQ_NEON_FIRST + index * every;
    if (t < on || t >= SEQ_FADE_IN_START + SEQ_CARD_EASE) return 0;
    return Math.min(
      easeInOut((t - on) / SEQ_NEON_FADE),
      1 - easeInOut((t - SEQ_FADE_IN_START) / SEQ_CARD_EASE)
    );
  }

  function updateSeqCredits(t) {
    const p = (t - SEQ_CREDITS_FROM) / (SEQ_CREDITS_UNTIL - SEQ_CREDITS_FROM);
    const rolling = seqCreditsSvg !== null && p >= 0 && p <= 1;
    seqCredits.style.display = rolling ? "" : "none";
    if (!rolling) return;
    const viewH = seqCredits.clientHeight;
    const rollH = seqCreditsSvg.getBoundingClientRect().height;
    seqCreditsSvg.style.transform = `translateY(${viewH - (viewH + rollH) * p}px)`;
  }

  const creditsLoaded = !HAS_SEQUENCE ? Promise.resolve() : d3.xml("svg/credits.svg" + CACHE_BUST).then((xml) => {
    const svg = document.importNode(xml.documentElement, true);
    // drawn at the 1920-frame scale: its own width (e.g. 905) out of 1920
    svg.style.width = `${(+svg.getAttribute("width") / 1920) * 100}%`;
    svg.removeAttribute("width");
    svg.removeAttribute("height");
    seqCredits.appendChild(svg);
    seqCreditsSvg = svg;
  });

  function updateSeqNeons(t) {
    let anyLit = false;
    seqNeons.forEach((pair, i) => {
      const o = seqNeonOpacity(t, i);
      if (o > 0) anyLit = true;
      pair.forEach((el) => (el.style.opacity = o));
    });
    // nothing lit -> drop the whole layer, so its blur filters cost nothing
    // for the rest of the video
    seqTitles.style.display = anyLit ? "" : "none";
  }

  // title_neons.svg holds the same design twice, each copy under its own
  // layer blur and the second one shifted a little, with one group per sign
  // inside each. Figma exports no names, so each sign is paired with its
  // twin by position: the copy's own offset applied, the nearest group.
  // Both twins light up together; the file's own blur and drop shadows are
  // all the glow they get.
  function buildSeqNeons(svg) {
    // the frame's own full-size backdrop (the same purple-to-black as
    // #seq-black, but sized to a 1080-tall frame) would never fade and would
    // cover the street as it comes in -- #seq-black already provides it
    // (only drawn rects -- the clip-path's own frame-sized rect must stay)
    svg.querySelectorAll("rect").forEach((rect) => {
      if (rect.closest("defs, clipPath, mask")) return;
      if (+rect.getAttribute("width") >= +svg.getAttribute("viewBox").split(" ")[2]) rect.remove();
    });
    const copies = Array.from(svg.querySelectorAll("g[filter]")).filter(
      (g) => g.parentElement.closest("g[filter]") === null
    );
    const signsOf = (copy) => Array.from(copy.children).filter((el) => el.tagName === "g");
    // each sign's own red drop shadow is dropped; the copy-wide layer blur
    // (the filter on the copy itself) stays
    copies.forEach((copy) => signsOf(copy).forEach((sign) => sign.removeAttribute("filter")));
    const centerOf = (el) => {
      const b = el.getBBox();
      return [b.x + b.width / 2, b.y + b.height / 2];
    };
    const [first, ...others] = copies;
    const firstCopyBox = first.getBBox();
    const pairs = signsOf(first).map((sign) => [sign]);
    others.forEach((copy) => {
      const copyBox = copy.getBBox();
      const dx = copyBox.x - firstCopyBox.x;
      const dy = copyBox.y - firstCopyBox.y;
      const unmatched = pairs.slice();
      signsOf(copy).forEach((sign) => {
        const [cx, cy] = centerOf(sign);
        let best = 0;
        let bestDist = Infinity;
        unmatched.forEach((pair, k) => {
          const [px, py] = centerOf(pair[0]);
          const d = Math.hypot(px + dx - cx, py + dy - cy);
          if (d < bestDist) {
            bestDist = d;
            best = k;
          }
        });
        unmatched[best].push(sign);
        unmatched.splice(best, 1);
      });
    });

    // A fixed shuffle (seeded, not Math.random) so the order is "random" but
    // the same on every play, scrub and offline render.
    let seed = 20261030;
    const nextRandom = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let k = pairs.length - 1; k > 0; k--) {
      const r = Math.floor(nextRandom() * (k + 1));
      [pairs[k], pairs[r]] = [pairs[r], pairs[k]];
    }
    // The neon flicker animates opacity too, so it can't share an element
    // with the reveal fade above (a running animation always wins): each
    // sign's contents go in an inner group that flickers, twins in step.
    const svgNS = "http://www.w3.org/2000/svg";
    pairs.forEach((pair) => {
      const delay = `${(-nextRandom() * 9).toFixed(2)}s`;
      pair.forEach((sign) => {
        const flicker = document.createElementNS(svgNS, "g");
        flicker.classList.add("flicker-unit");
        flicker.style.setProperty("--flicker-delay", delay);
        while (sign.firstChild) flicker.appendChild(sign.firstChild);
        sign.appendChild(flicker);
        sign.style.opacity = 0;
      });
    });
    return pairs;
  }

  const titlesLoaded = !HAS_SEQUENCE ? Promise.resolve() : d3.xml("svg/title_neons.svg" + CACHE_BUST).then((xml) => {
    const svg = document.importNode(xml.documentElement, true);
    svg.removeAttribute("width");
    svg.removeAttribute("height");
    seqTitles.appendChild(svg);
    // getBBox() needs the layer rendered; the next frame hides it again
    // until the first neon lights up.
    seqTitles.style.display = "";
    seqNeons = buildSeqNeons(svg);
  });

  function formatSeqClock(t) {
    const tenths = Math.floor(t * 10);
    const min = Math.floor(tenths / 600);
    const sec = Math.floor(tenths / 10) % 60;
    return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${tenths % 10}`;
  }

  function startSequence() {
    seqClock = 0;
    seqStarted = true;
    seqEnded = false;
    seqInTail = false;
    seqLastFrame = null;
  }

  function endSequence() {
    seqClock = SEQ_END;
    seqEnded = true;
    seqInTail = false;
    moving = false;
    playButton.text("Play");
    song.pause();
    song.currentTime = 0;
    // back to the pre-1945 state (bare plate, no signs) behind the black,
    // so the next press starts the storyboard cleanly from the top.
    currentYear = null;
    updateProspetto(currentYear);
    radialTimeline();
  }

  // Jump the whole storyboard to t seconds, playing or paused -- the audio
  // follows, and so (next frame) do the year, overlays and readout.
  function seekSequence(t) {
    seqStarted = true;
    seqEnded = false;
    seqClock = t;
    seqLastFrame = null;
    seqInTail = t >= song.duration;
    if (seqInTail) {
      song.pause();
      song.currentTime = song.duration;
    } else {
      seqSeekTarget = t;
      song.currentTime = t;
      if (moving && song.paused) song.play();
    }
  }

  function syncPlaceCaption() {
    const show =
      currentYear === null && seqClock >= SEQ_PLACE_FROM && seqClock < SEQ_PLACE_UNTIL;
    if (show === seqPlaceShown) return;
    seqPlaceShown = show;
    if (show) fadeTextTo(yearDisplay, SEQ_PLACE_CAPTION);
    // leaving the window by reaching a year: updateProspetto() already put
    // that year in the slot, so only blank it when no year took over
    else if (currentYear === null) fadeTextTo(yearDisplay, "");
  }

  function syncYearToClock() {
    const year = yearAtAudioTime(seqClock);
    if (year === currentYear) return;
    currentYear = year;
    updateProspetto(currentYear);
    radialTimeline();
    if (year !== null) slider.value(year);
  }

  // While the song plays its own currentTime is the clock, so the overlays,
  // the year and the readout all stay locked to the audio.
  let renderStartedAt = 0;
  let onFacadeReady = () => {};
  function paintSeq(now) {
    if (seqStarted && !seqEnded) {
      if (RENDER) {
        seqClock = RENDER_FROM + (performance.now() - renderStartedAt) / 1000;
      } else if (seqScrubbing) {
        // the handle is the clock while it's held, whatever the audio says
        seqClock = +seqScrub.value;
      } else if (seqSeekTarget !== null) {
        seqClock = seqSeekTarget;
        if (!song.seeking) seqSeekTarget = null;
      } else if (!seqInTail) {
        if (song.ended) seqInTail = true;
        else seqClock = song.currentTime;
      }
      if (seqInTail && moving && seqLastFrame !== null) {
        seqClock += (now - seqLastFrame) / 1000;
      }
      syncYearToClock();
      syncPlaceCaption();
      // the lyrics follow the storyboard clock frame by frame, same as
      // everything else (see setUpKaraoke)
      karaoke.showAt(seqClock);
      if (seqClock >= SEQ_END) endSequence();
    }
    seqLastFrame = now;
    seqTimer.textContent = formatSeqClock(seqClock);
    seqBlack.style.opacity = seqStarted ? seqBlackOpacity(seqClock) : 0;
    seqBlack.style.setProperty(
      "--deep-black",
      seqStarted ? 1 - Math.min(1, seqClock / SEQ_DEEP_BLACK_FADE) : 0
    );
    seqTitle.style.opacity = seqStarted ? seqTitleOpacity(seqClock) : 0;
    seqTitleCard.style.opacity = seqStarted
      ? seqTitleOpacity(seqClock, SEQ_TITLE_CARD_WINDOWS)
      : 0;
    // the storyboard's clock while it runs, so a given moment of the song
    // always shows the same state (preview and render alike)
    updateLightSequences(seqStarted ? seqClock : now / 1000);
    updateSeqNeons(seqStarted ? seqClock : -1);
    updateSeqCredits(seqStarted ? seqClock : -1);
    if (!seqScrubbing) seqScrub.value = seqClock;
  }

  function seqFrame(now) {
    paintSeq(now);
    if (RENDER) syncRenderAnimations();
    requestAnimationFrame(seqFrame);
  }
  requestAnimationFrame(seqFrame);

  // CSS animations/transitions and el.animate() run on the browser's real
  // clock, which the faked one doesn't touch -- so in render mode each one
  // is paused the moment it's first seen and then stepped by hand to the
  // faked time elapsed since. Checked on every (faked) animation frame, so
  // one is at most a frame late to start; finite ones are dropped once
  // done, leaving their end state in place.
  const renderAnimationStart = new WeakMap();
  function syncRenderAnimations() {
    const now = performance.now();
    document.getAnimations().forEach((animation) => {
      if (!renderAnimationStart.has(animation)) {
        renderAnimationStart.set(animation, now);
        animation.pause();
      }
      const elapsed = now - renderAnimationStart.get(animation);
      if (elapsed >= animation.effect.getComputedTiming().endTime) animation.cancel();
      else animation.currentTime = elapsed;
    });
  }

  // Seeking the <video> itself per frame proved unreliable in headless
  // Chrome (its seeked event sometimes never comes once screenshots are
  // being taken), so render mode swaps it for a canvas showing the crowd
  // video's own frames, which render.mjs extracts as PNGs beforehand
  // (?piazzaFrames=<count>). Same box, same .piazza-layer styling.
  function renderPiazzaCanvas() {
    const video = document.getElementById("piazza-bg");
    const canvas = document.createElement("canvas");
    canvas.className = video.className;
    // the video's own size
    canvas.width = 1376;
    canvas.height = 768;
    canvas.style.display = "none";
    video.replaceWith(canvas);
    return canvas;
  }

  // One at a time, each fully decoded up front so drawing it is instant:
  // decoding all 90 big PNGs at once in the browser sometimes failed
  // outright ("The source image cannot be decoded"), so each also gets a
  // couple of retries.
  async function loadPiazzaFrames() {
    const count = +RENDER_PARAMS.get("piazzaFrames");
    for (let i = 0; i < count; i++) {
      const url = `${PIAZZA_FRAMES_DIR}${String(i + 1).padStart(3, "0")}.png`;
      for (let attempt = 1; ; attempt++) {
        try {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`${url}: ${response.status}`);
          piazzaFrames[i] = await createImageBitmap(await response.blob());
          break;
        } catch (err) {
          if (attempt === 3) throw err;
        }
      }
    }
  }

  // Draws the frame the crowd video would be on had it been playing
  // (looping) since setCrowdVisible() showed it. The faked clock moves in
  // whole milliseconds (33, 67, 100...), so the frame is rounded, not
  // floored -- 33ms is frame 1, not frame 0 again.
  function syncRenderVideo() {
    if (!crowdVisible) return;
    const elapsed = (performance.now() - crowdShownAt) / 1000;
    const frame = Math.round(elapsed * PIAZZA_VIDEO_FPS) % piazzaFrames.length;
    piazzaVideo.getContext("2d").drawImage(piazzaFrames[frame], 0, 0);
  }

  if (RENDER) {
    const facadeReady = new Promise((resolve) => (onFacadeReady = resolve));
    const videoReady = loadPiazzaFrames();
    window.renderEnd = SEQ_END;
    window.renderReady = Promise.all([
      facadeReady,
      titlesLoaded,
      creditsLoaded,
      karaoke.ready,
      videoReady,
      document.fonts.ready,
    ]);
    // called once the faked clock is paused: the storyboard's RENDER_FROM
    // is pinned to this moment
    window.renderStart = () => {
      renderStartedAt = performance.now();
      startSequence();
    };
    // brings every layer to the faked clock's current time, ready to be
    // captured
    window.renderFrame = () => {
      paintSeq(performance.now());
      syncRenderAnimations();
      syncRenderVideo();
    };
  }

  seqScrub.addEventListener("pointerdown", () => (seqScrubbing = true));
  // released anywhere, not just over the bar (change doesn't fire at all
  // when the handle ends up where it started)
  ["pointerup", "pointercancel"].forEach((type) =>
    window.addEventListener(type, () => (seqScrubbing = false))
  );
  seqScrub.addEventListener("input", () => seekSequence(+seqScrub.value));

  playButton.on("click", togglePlay);

  // "A" toggles play/pause from anywhere on the page, same as the button.
  // e.repeat guards against the key firing continuously while held down.
  // Pages without the button (articolo.html) don't play the song at all.
  if (!playButton.empty()) window.addEventListener("keydown", function (e) {
    if (!e.repeat && e.key.toLowerCase() === "a") togglePlay();
  });

  //////// SVG PROSPETTO ////////

  // svg/facade/facade.svg is made from the original drawing ("svg/CARMINATI_
  // REAL_forSVG copy_210213.svg") by scripts/optimize-facade.py: the same
  // vectors, its photos moved out to svg/facade/ (15 MB -> 4.7 MB). Edit the
  // original, then run the script again.
  d3.xml("svg/facade/facade.svg" + CACHE_BUST).then(function (xml) {
    const mapHeight = 600;

    // The facade in the source artwork's own coordinates starts at x=164 and
    // is 801 wide, with 164 of margin intended on each side. Cropping the
    // viewBox to exactly that region (rather than the full window width)
    // centers the facade and hides the rest of the artwork -- the browser
    // then scales this fixed crop to fit #map (preserveAspectRatio defaults
    // to "xMidYMid meet"), so no extra side content is ever revealed.
    const FACADE_START_X = 164;
    const FACADE_WIDTH = 801;
    const FACADE_MARGIN = 164;
    const viewBoxX = FACADE_START_X - FACADE_MARGIN;
    const viewBoxWidth = FACADE_MARGIN + FACADE_WIDTH + FACADE_MARGIN;

    const loghiSvg = d3
      .select("#map")
      .append("svg")
      .attr("width", "100%")
      .attr("height", "100%")
      .attr("viewBox", viewBoxX + " 0 " + viewBoxWidth + " " + mapHeight);

    // fill (and other presentation attributes) on the source file's root
    // <svg> are inherited by every path that doesn't set its own -- moving
    // only the inner <g> into our wrapper drops that inheritance, so paths
    // meant to be unfilled (fill:none, e.g. outline-only shapes) fall back
    // to SVG's true default fill, black. Carry the root's own attributes
    // over so the same cascade applies here.
    const sourceRoot = xml.documentElement;
    ["fill", "stroke", "color"].forEach((attr) => {
      const value = sourceRoot.getAttribute(attr);
      if (value !== null) loghiSvg.attr(attr, value);
    });

    const svgMap = xml.getElementsByTagName("g")[0];
    // <defs> (gradients, clip-paths) can sit as a sibling of the main <g>
    // rather than inside it -- grab it too, or every url(#...) reference
    // inside svgMap (e.g. window gradients) points at nothing once moved.
    const svgDefs = Array.from(xml.getElementsByTagName("defs"));

    loghiSvg.node().appendChild(svgMap);
    svgDefs.forEach((defs) => loghiSvg.node().appendChild(defs));
    hideDrawnFacade(svgMap);
    applyNeonGlow(svgMap.querySelector("#Logos"));
    logoAccentColor = buildLogoAccentColorMap(svgMap.querySelector("#Logos"));
    // articolo.html's treemap paints each sign in this same color
    document.dispatchEvent(new CustomEvent("duomolights:colors"));
    // Only the node where each logo starts gets the year-based opacity
    // toggle: one with no [data-logo] ancestor, or one whose name differs
    // from its nearest ancestor's (a distinct sign nested inside another,
    // see sync-data-logo.py). Nested parts of the same sign inherit the
    // fade from it -- toggling them too would write an inline opacity:1
    // over their own authored opacity (e.g. Figma's dimmed, blurred
    // "broken neon" letters in farmacia1/2), flattening them to full.
    groups = d3
      .select("#Logos")
      .selectAll("[data-logo]")
      .filter(function () {
        const owner = this.parentElement.closest("[data-logo]");
        return !owner || owner.dataset.logo !== this.dataset.logo;
      });

    warnAboutUnmatchedLogos(dataset, groups);

    groups.style("opacity", function () {
      if (currentYear === null) return 0;
      const key = normalizeLogoKey(this.dataset.logo);
      return mapStart.get(key) <= currentYear && mapEnd.get(key) >= currentYear
        ? 1
        : 0;
    });
    // Mirrors updateProspetto()'s crowd toggle, in case Play was pressed
    // (advancing currentYear past null) before this slower SVG fetch
    // resolved -- without this the facade would catch up but the street
    // would stay stuck on the empty plate.
    setCrowdVisible(currentYear !== null);
    // Repaint now that logoAccentColor is populated -- the very first call
    // (below, right after this whole d3.xml().then() chain is set up) ran
    // before this slower fetch resolved, so every arc drew in the muted
    // fallback color until now.
    radialTimeline();
    // The light sequences measure the artwork (getBBox), which forces the
    // whole facade to lay out right here, before its first paint -- and
    // that made the first frames after load several hundred ms slower to
    // draw. Run after the first frame instead (rAF lands just before it,
    // the timeout just after); the logo wall clones the signs, so it waits
    // for their sequences too, and so does the render.
    requestAnimationFrame(() =>
      setTimeout(() => {
        applyLightSequences(svgMap.querySelector("#Logos"));
        // after the sequences, which split some units (sarti) and have
        // already laid the artwork out (getBBox)
        applyFacadeGlow(svgMap.querySelector("#Logos"));
        lazyBuildLogoWall(dataset, svgMap.querySelector("#Logos"), loghiSvg.node());
        buildLogoFigures(svgMap.querySelector("#Logos"), loghiSvg.node());
        onFacadeReady();
      })
    );
  });

  // Surfaces mismatches between the CSV and the artwork instead of letting
  // them fail silently as a permanently hidden element.
  function warnAboutUnmatchedLogos(dataset, svgGroups) {
    const svgKeys = new Set(
      svgGroups.nodes().map((node) => normalizeLogoKey(node.dataset.logo))
    );
    const csvKeys = new Set(dataset.map((d) => normalizeLogoKey(d.logoName)));

    for (const d of dataset) {
      const key = normalizeLogoKey(d.logoName);
      if (!svgKeys.has(key)) {
        console.warn(`[duomoLights] "${d.logoName}" è nel CSV ma nessun nodo SVG ha data-logo="${key}"`);
      }
    }
    svgGroups.each(function () {
      const key = normalizeLogoKey(this.dataset.logo);
      if (!csvKeys.has(key)) {
        console.warn(`[duomoLights] il nodo SVG con data-logo="${this.dataset.logo}" non ha nessuna riga corrispondente in logos.csv`);
      }
    });
  }

  // The source artwork's drawn facade is replaced on screen by the looping
  // piazza video sitting behind this SVG (see #piazza-bg in index.html) --
  // these groups are hidden rather than deleted from the file, so the
  // original illustration stays recoverable if the video approach changes.
  // "Layer 1" / "Group 11" are guide layers that sit outside #viewport
  // entirely (siblings of #layout, found while prototyping the swap in
  // test_overlay.html), and the embedded photo rect was a static stand-in
  // used to check logo alignment before the video existed.
  const HIDDEN_FACADE_IDS = [
    "Background",
    "Pavement",
    "Sides",
    "Fondo Prospetto",
    "Layer2",
    "Generated Image October 15, 2026 - 7_46AM 1",
  ];
  const HIDDEN_ROOT_IDS = ["Layer 1", "Group 11"];

  function hideDrawnFacade(svgMap) {
    const viewport = svgMap.querySelector("#viewport");
    HIDDEN_FACADE_IDS.forEach((id) => {
      const el = viewport && viewport.querySelector(`[id="${id}"]`);
      if (el) el.style.display = "none";
    });
    HIDDEN_ROOT_IDS.forEach((id) => {
      const el = svgMap.querySelector(`[id="${id}"]`);
      if (el) el.style.display = "none";
    });
  }

  // Some signs shouldn't glow at all -- e.g. copertura1990 is scaffolding
  // sheeting, not an illuminated sign, and a few real signs (benetton, the
  // acqua da tavola pair, jodont, radimi, dentifricioKnapp, the two
  // L'Europeo signs, safar, deDeFe, florio, istitutoZanoni, eberhard) were
  // asked to stay plain. Keyed by the same normalized logoName used
  // everywhere else to match CSV rows.
  const NO_GLOW_LOGOS = new Set(
    [
      "benetton",
      "copertura1990",
      "lAcquaDaTavola1",
      "acquaDaTavola2",
      "jodont",
      "radimi",
      "dentifricioKnapp",
      "lEuropeo",
      "lEuropeo2",
      "safar",
      "deDeFe",
      "florio",
      "istitutoZanoni",
      "eberhard",
    ].map(
      normalizeLogoKey
    )
  );

  // A part whose own color is too dark to show as a halo, glowing in a
  // brighter one picked by hand instead: the navy upper half of the Kores
  // K square, whose #1D0B80 glow was invisible, leaving the red half's
  // halo all around it. Also white tubes over a tinted fill (marzotto's
  // star and dots), whose fill would otherwise set the glow. Keyed by logo,
  // then by the accent color found.
  const GLOW_COLOR_OVERRIDES = {
    kores1: { "#1D0B80": "#3060FF" },
    kores2: { "#1D0B80": "#3060FF" },
    marzotto: { "#C8DCF6": "#FFFFFF", "#5F95A3": "#FFFFFF" },
  };

  // Gives each logo a neon-style glow in its own accent color, derived from
  // the artwork itself (the most common non-neutral fill/stroke in it) so
  // every logo stays coherent without being colored by hand. A sign drawn as
  // several color-distinct parts (e.g. a white frame around a red name) gets
  // the glow applied per direct sub-group instead of once for the whole
  // sign, so each part glows its own color rather than the sign's single
  // most-common color. Signs with no such sub-structure (flat artwork, no
  // nested <g>) fall back to glowing as one piece. --flicker-delay is set
  // once per sign and inherits down to every part, so a multi-color sign
  // still flickers as a single unit, just tinted differently per part.
  function applyNeonGlow(logosGroup) {
    if (!logosGroup) return;
    Array.from(logosGroup.children).forEach((group) => {
      if (group.tagName !== "g" || !group.dataset.logo) return;
      if (NO_GLOW_LOGOS.has(normalizeLogoKey(group.dataset.logo))) {
        // painted/printed signs, not self-lit -- dimmed (.unlit, an SVG
        // filter) so they read as lit only by the street, not glowing on
        // their own.
        group.classList.add("unlit");
        setSvgFilter(group, unlitFilterUrl());
        return;
      }
      group.style.setProperty("--flicker-delay", `${(-Math.random() * 9).toFixed(2)}s`);

      // A layer named only to group a light sequence's steps (cocacola1's
      // Main/Side) isn't a part of its own: its sub-groups glow in their
      // own colors, as they did before the layer existed. Likewise a part
      // holding a layer the user named "White" (marzotto's white tubes,
      // drawn beside orange-outlined letters) is split into its sub-groups,
      // so the white layer glows white instead of in the letters' orange.
      const subGroups = (el) => Array.from(el.children).filter((k) => k.tagName === "g");
      const parts = subGroups(group).flatMap((c) =>
        isSequenceLayer(c) || subGroups(c).some((k) => k.id === "White") ? subGroups(c) : [c]
      );

      if (parts.length === 0) {
        // A flat sign's flicker animation lands on this exact group -- and
        // a running CSS animation always wins over any other source for the
        // property it animates, so updateProspetto()'s year-based opacity
        // fade (also targeting [data-logo], also setting opacity) would be
        // silently overridden and the sign would stay visible forever.
        // Wrap it in an extra group carrying the same data-logo: the
        // wrapper owns the year-based fade untouched by any animation,
        // while the flicker keeps animating the original group inside it.
        const wrapper = document.createElementNS("http://www.w3.org/2000/svg", "g");
        wrapper.dataset.logo = group.dataset.logo;
        group.parentNode.insertBefore(wrapper, group);
        wrapper.appendChild(group);
      }

      const glowUnits = (parts.length > 0 ? parts : [group]).map((unit) => {
        // A part that carries its own authored filter or opacity (Figma's
        // layer blur on dimmed "broken neon" letters, e.g. coopFarmaceutica2)
        // would lose both to .glow-unit: the CSS drop-shadow filter replaces
        // the filter attribute, and the flicker animation overrides the
        // opacity. Glow and flicker go on a wrapper around it instead, so
        // the part keeps its own blur and dimming inside the glow.
        if (unit === group) return unit;
        if (!unit.hasAttribute("filter") && !unit.hasAttribute("opacity")) return unit;
        const wrapper = document.createElementNS("http://www.w3.org/2000/svg", "g");
        unit.parentNode.insertBefore(wrapper, unit);
        wrapper.appendChild(unit);
        return wrapper;
      });
      glowUnits.forEach((unit) => {
        unit.classList.add("glow-unit");
        const found = pickAccentColor(unit);
        const overrides = GLOW_COLOR_OVERRIDES[normalizeLogoKey(group.dataset.logo)] || {};
        const color = overrides[found] || found;
        if (color) unit.style.setProperty("--glow-color", color);
      });
    });
  }

  // Each facade glow unit gets its filter (once), after the light sequences
  // have settled which groups are units: a part that stopped being one
  // (sarti's dark backing, its glow moved to the tube) keeps none.
  function applyFacadeGlow(logosGroup) {
    if (!logosGroup) return;
    logosGroup.querySelectorAll(".glow-unit").forEach((unit) => setSvgFilter(unit, glowFilterUrl(unit, "facade")));
  }

  // Many of the real signs were animated: parts of them switched on one
  // after another, held, then all went dark and the cycle started again.
  // Each entry splits a sign's lit shapes into steps (by geometry, not by
  // Figma layer names, so it survives re-exports) and says when each step
  // turns on within one cycle, in seconds (a list, or a function of the
  // step's index); everything goes off at offAt (one time for all steps, or
  // a list, one per step -- a step that goes off earlier in the cycle than
  // it comes on stays lit across the cycle's end). Shapes in no step stay
  // lit all the time.
  // One step per Figma layer the user named for its sequence (re-exports
  // can suffix a repeated name: Arm1_2), its shapes in drawing order.
  const SEQUENCE_LAYERS = ["Main", "Side"];
  function isSequenceLayer(el) {
    return SEQUENCE_LAYERS.some((name) => new RegExp(`^${name}(_\\d+)?$`).test(el.id));
  }

  function layerSteps(shapes, sign, names) {
    return names.map((name) =>
      Array.from(sign.querySelectorAll(`[id^="${name}"] *`)).filter((s) => shapes.includes(s))
    );
  }

  const KORES_ARMS = {
    cycle: 0.5,
    onAt: [0, 0.25],
    offAt: [0.32, 0.07],
    steps(shapes, sign) {
      return layerSteps(shapes, sign, ["Arm1", "Arm2"]);
    },
  };

  const LIGHT_SEQUENCES = {
    technics: {
      cycle: 8,
      offAt: 6.5,
      onAt: [0.6, 0.95, 1.3, 1.65, 2.0, 2.6, 3.2],
      // the stripes under the name from the top one down (left and right
      // halves of each stripe together), then the name, then the top line;
      // the dark backing panel isn't a tube and stays as it is
      steps(shapes, sign) {
        const signBox = sign.getBBox();
        const tubes = shapes.filter((s) => {
          const box = s.getBBox();
          return box.width * box.height < signBox.width * signBox.height * 0.5;
        });
        const lines = tubes.filter((s) => getComputedStyle(s).stroke !== "none");
        const name = tubes.filter((s) => !lines.includes(s));
        const top = Math.min(...lines.map((s) => s.getBBox().y));
        const stripes = d3.groups(
          lines.filter((s) => s.getBBox().y > top + 1),
          (s) => Math.round(s.getBBox().y)
        );
        return [
          ...stripes.sort((a, b) => a[0] - b[0]).map(([, group]) => group),
          name,
          lines.filter((s) => !stripes.some(([, group]) => group.includes(s))),
        ];
      },
    },
    // the white outline around the J, V and C only comes on now and then;
    // the HI-FI below is white too, but sits in the lower half
    jvc: {
      cycle: 13,
      offAt: 11,
      onAt: [7.5],
      steps(shapes, sign) {
        const signBox = sign.getBBox();
        return [
          shapes.filter(
            (s) =>
              getComputedStyle(s).fill === "rgb(255, 255, 255)" &&
              s.getBBox().y < signBox.y + signBox.height / 2
          ),
        ];
      },
    },
    // the letters of the name one at a time, left to right; the K symbol
    // (taller) and the small HI-FI stay lit
    kenwood: {
      cycle: 7,
      offAt: 5.5,
      onAt: (i) => 0.5 + i * 0.4,
      steps(shapes, sign) {
        const signHeight = sign.getBBox().height;
        return shapes
          .filter((s) => {
            const h = s.getBBox().height / signHeight;
            return h > 0.35 && h < 0.7;
          })
          .sort((a, b) => a.getBBox().x - b.getBBox().x)
          .map((s) => [s]);
      },
    },
    // same, but the name is drawn as one compound path (the widest shape),
    // split here into one path per letter first
    ariston: {
      cycle: 7,
      offAt: 5.5,
      onAt: (i) => 0.5 + i * 0.4,
      steps(shapes) {
        const name = shapes.reduce((a, b) => (b.getBBox().width > a.getBBox().width ? b : a));
        return splitIntoLetters(name).map((s) => [s]);
      },
    },
    // the red outline, then "acqua minerale" (white), then the name
    ferrarelle: {
      cycle: 7,
      offAt: 5.5,
      onAt: [0.6, 1.4, 2.2],
      steps(shapes) {
        const outline = shapes.reduce((a, b) => (b.getBBox().width > a.getBBox().width ? b : a));
        const white = (s) => getComputedStyle(s).fill === "rgb(255, 255, 255)";
        return [
          [outline],
          shapes.filter((s) => s !== outline && white(s)),
          shapes.filter((s) => s !== outline && !white(s)),
        ];
      },
    },
    // the 1980-82 sign: "chiusure lampo" (blue), then "Yoshida Italia"
    // (red), then YKK (yellow), then the illustration on the right
    ykk2: {
      cycle: 7,
      offAt: 5.5,
      onAt: [0.6, 1.4, 2.2, 3.0],
      steps(shapes, sign) {
        const signBox = sign.getBBox();
        const isIllustration = (s) => s.getBBox().x > signBox.x + signBox.width * 0.8;
        const illustration = shapes.filter(isIllustration);
        const text = shapes.filter((s) => !isIllustration(s));
        const hue = (s) => d3.hsl(getComputedStyle(s).fill).h;
        return [
          text.filter((s) => hue(s) > 180 && hue(s) < 270),
          text.filter((s) => hue(s) < 20 || hue(s) > 340),
          text.filter((s) => hue(s) > 40 && hue(s) < 80),
          illustration,
        ];
      },
    },
    // the illustration on the left stays lit; "apri", "l'occhio,", "bevi"
    // (yellow, one word at a time), then the name
    giommi: {
      cycle: 7,
      offAt: 5.5,
      onAt: [0.6, 1.4, 2.2, 3.0],
      steps(shapes, sign) {
        const signBox = sign.getBBox();
        const lettering = shapes.filter((s) => s.getBBox().x > signBox.x + signBox.width * 0.18);
        const isTagline = (s) => getComputedStyle(s).fill === "rgb(241, 234, 50)";
        // letters within a word sit under 1 apart, words over 2
        const words = groupIntoWords(lettering.filter(isTagline), 1.5);
        return [...words, lettering.filter((s) => !isTagline(s))];
      },
    },
    // VARIG and "linee aeree brasiliane" together, then the yellow lines on
    // the right one at a time: "Milano", "Rio", "non stop"; the red frame
    // (the widest shape) stays lit
    varig: {
      cycle: 7,
      offAt: 5.5,
      onAt: [0.6, 1.4, 2.2, 3.0],
      steps(shapes) {
        const frame = shapes.reduce((a, b) => (b.getBBox().width > a.getBBox().width ? b : a));
        const isYellow = (s) => getComputedStyle(s).fill === "rgb(234, 191, 17)";
        const rows = d3.groups(shapes.filter(isYellow), (s) => Math.round(s.getBBox().y / 4));
        return [
          shapes.filter((s) => s !== frame && !isYellow(s)),
          ...rows.sort((a, b) => a[0] - b[0]).map(([, row]) => row),
        ];
      },
    },
    // mostly lit: every now and then the white parts -- the name and the
    // panel's border -- go off for a moment; the blue panel stays lit
    bancolariano: {
      cycle: 11,
      offAt: 11,
      onAt: [1.2],
      steps(shapes) {
        const white = "rgb(255, 255, 255)";
        const borders = shapes
          .filter((s) => getComputedStyle(s).stroke === white && getComputedStyle(s).fill !== white)
          .map((panel) => {
            // the border is the panel's own stroke: split it into a path of
            // its own, drawn over the panel, so it can switch on its own
            const border = panel.cloneNode(false);
            border.removeAttribute("id");
            border.setAttribute("fill", "none");
            border.style.fill = "none";
            panel.setAttribute("stroke", "none");
            panel.style.stroke = "none";
            panel.after(border);
            return border;
          });
        return [[...shapes.filter((s) => getComputedStyle(s).fill === white), ...borders]];
      },
    },
    // the letters of "copia Oce" one at a time, left to right; the white
    // disc and the red lettering inside it stay lit
    copiaoce: {
      cycle: 7,
      offAt: 5.5,
      onAt: (i) => 0.5 + i * 0.35,
      steps(shapes) {
        const white = (s) => getComputedStyle(s).fill === "rgb(255, 255, 255)";
        const discs = shapes.filter(white).map((s) => s.getBBox());
        const inDisc = (s) => {
          const box = s.getBBox();
          return discs.some(
            (d) => box.x >= d.x - 1 && box.y >= d.y - 1 && box.x + box.width <= d.x + d.width + 1 &&
              box.y + box.height <= d.y + d.height + 1
          );
        };
        return shapes
          .filter((s) => !white(s) && !inDisc(s))
          .sort((a, b) => a.getBBox().x - b.getBBox().x)
          .map((s) => [s]);
      },
    },
    // B-U-L-O-V-A one letter at a time (the clocks below are signs of
    // their own and keep running)
    bulova: {
      cycle: 7,
      offAt: 5.5,
      onAt: (i) => 0.5 + i * 0.45,
      steps(shapes) {
        return shapes.sort((a, b) => a.getBBox().x - b.getBBox().x).map((s) => [s]);
      },
    },
    // one element at a time: the red outline behind the name, B-u-r-g-h-y
    // (each with its small red counters), the swoosh under it, then the
    // white bar and the burger on the right; the dashed frame stays lit
    burghyinsegna: {
      cycle: 7,
      offAt: 5.5,
      onAt: (i) => 0.5 + i * 0.35,
      steps(shapes) {
        const box = (s) => s.getBBox();
        const fill = (s) => getComputedStyle(s).fill;
        const widest = (list) => list.reduce((a, b) => (box(b).width > box(a).width ? b : a));
        const filled = shapes.filter((s) => fill(s) !== "none"); // the frame is stroke-only
        const outline = widest(filled.filter((s) => fill(s) === "rgb(220, 22, 8)"));
        const nameEnd = box(outline).x + box(outline).width;
        const name = filled.filter((s) => s !== outline && box(s).x < nameEnd);
        const right = filled.filter((s) => box(s).x >= nameEnd);
        const swoosh = widest(name.filter((s) => fill(s) === "rgb(221, 205, 18)"));
        const letters = name
          .filter((s) => s !== swoosh && box(s).width >= 4.5)
          .sort((a, b) => box(a).x - box(b).x)
          .map((s) => [s]);
        // the small bits (counters, the tail of the y) go with the letter
        // they sit in
        name
          .filter((s) => s !== swoosh && box(s).width < 4.5)
          .forEach((bit) => {
            const b = box(bit);
            const cx = b.x + b.width / 2;
            const cy = b.y + b.height / 2;
            const letter = letters.find(([l]) => {
              const lb = box(l);
              return cx >= lb.x && cx <= lb.x + lb.width && cy >= lb.y && cy <= lb.y + lb.height;
            });
            if (letter) letter.push(bit);
          });
        const white = right.filter((s) => fill(s) === "rgb(255, 255, 255)");
        return [[outline], ...letters, [swoosh], white, right.filter((s) => !white.includes(s))];
      },
    },
    // the red name and the yellow corners stay lit; the blue frame and the
    // white lines above and below come on a moment later
    toshiba: {
      cycle: 8,
      offAt: 6.5,
      onAt: [1.5],
      steps(shapes) {
        const hue = (s) => d3.hsl(getComputedStyle(s).fill);
        return [
          shapes.filter((s) => {
            const { h, s: sat, l } = hue(s);
            return l > 0.95 || (sat > 0.3 && h > 190 && h < 250);
          }),
        ];
      },
    },
    // white "Brill", then the three blue lines, which then blink (half a
    // second on, half off); the illustration and red frame stay lit
    brill: {
      cycle: 9,
      offAt: 8,
      onAt: [0.6, 1.4],
      blink: [0, 1],
      steps(shapes, sign) {
        const fill = (s) => d3.hsl(getComputedStyle(s).fill);
        const box = sign.getBBox();
        // white below the illustration (its own white bits are mask strokes)
        return [
          shapes.filter((s) => fill(s).l > 0.95 && s.getBBox().y > box.y + box.height * 0.7),
          shapes.filter((s) => s.tagName === "rect" && fill(s).h > 200 && fill(s).h < 250),
        ];
      },
    },
    // the typist's two arms, drawn as layers Arm1 and Arm2 for exactly
    // this (picked by name, unlike the rest), take turns nonstop, both lit
    // for a moment at every swap
    kores1: KORES_ARMS,
    kores2: KORES_ARMS,
    // layer Main ("Bevete Coca-Cola"), then layer Side (the roundel with
    // the boy and the bottle); "Neon Scolari" below stays lit, and so do
    // the dark backing panels, which aren't tubes
    cocacola1: {
      cycle: 7,
      offAt: 5.5,
      onAt: [0.6, 1.6],
      steps(shapes, sign) {
        const lit = shapes.filter((s) => {
          const fill = getComputedStyle(s).fill;
          return fill === "none" || d3.hsl(fill).l > 0.25;
        });
        return layerSteps(lit, sign, SEQUENCE_LAYERS);
      },
    },
    // green "3 Valletti", then the blue of "Sarti", then its white outline;
    // the dark backing of "3 Valletti" isn't a tube and stays as it is
    sarti: {
      cycle: 7,
      offAt: 5.5,
      onAt: [0.6, 1.4, 2.2],
      steps(shapes) {
        // the white paths inside "3 Valletti"'s <mask> only cut its outline
        const tubes = shapes.filter((s) => !s.closest("mask"));
        const fill = (color) => tubes.filter((s) => getComputedStyle(s).fill === color);
        const valletti = fill("rgb(0, 223, 145)");
        // its dark backing shares the tube's glowing group and would keep
        // haloing green while the tube is off: the glow moves to the tube
        valletti.forEach((tube) => {
          const unit = tube.closest(".glow-unit");
          if (!unit) return;
          const glow = document.createElementNS("http://www.w3.org/2000/svg", "g");
          glow.classList.add("glow-unit");
          glow.style.setProperty("--glow-color", unit.style.getPropertyValue("--glow-color"));
          tube.before(glow);
          glow.appendChild(tube);
          unit.classList.remove("glow-unit");
        });
        return [valletti, fill("rgb(44, 109, 238)"), fill("rgb(255, 255, 255)")];
      },
    },
    // "Banca", "Agricola", "Milanese", one word at a time (letters within
    // a word under 2 apart, words about 7)
    bancaagricolami: {
      cycle: 7,
      offAt: 5.5,
      onAt: [0.6, 1.4, 2.2],
      steps(shapes) {
        return groupIntoWords(shapes, 4);
      },
    },
    // "Cassa di / Risparmio / di Torino" one word at a time, then the white
    // CRT; the yellow bars at the sides (as tall as two lines) stay lit
    crt1: {
      cycle: 7,
      offAt: 5.5,
      onAt: (i) => 0.5 + i * 0.6,
      steps(shapes) {
        const white = (s) => getComputedStyle(s).fill === "rgb(255, 255, 255)";
        const text = shapes.filter((s) => !white(s) && s.getBBox().height < 15);
        return [...wordsInRows(text, 0.4), shapes.filter(white)];
      },
    },
    // "Banca CRT", then "Cassa / di Risparmio / di Torino", one word at a
    // time; the blue and yellow bars on the left stay lit
    crt2: {
      cycle: 7,
      offAt: 5.5,
      onAt: (i) => 0.5 + i * 0.5,
      steps(shapes) {
        const white = shapes.filter((s) => getComputedStyle(s).fill === "rgb(255, 255, 255)");
        const big = white.filter((s) => s.getBBox().height > 15);
        const small = white.filter((s) => !big.includes(s));
        return [...wordsInRows(big, 0.15), ...wordsInRows(small, 0.15)];
      },
    },
  };
  // Lines of text top to bottom, each split into words: letters go on the
  // same line while their vertical centers stay close, and a word gap is
  // wider than gapRatio times that line's height.
  function wordsInRows(letters, gapRatio) {
    const center = (s) => s.getBBox().y + s.getBBox().height / 2;
    const heights = letters.map((s) => s.getBBox().height).sort((a, b) => a - b);
    const lineBreak = heights[Math.floor(heights.length / 2)] / 2;
    const rows = [];
    let previous = -Infinity;
    letters
      .sort((a, b) => center(a) - center(b))
      .forEach((s) => {
        if (center(s) - previous > lineBreak) rows.push([]);
        rows[rows.length - 1].push(s);
        previous = center(s);
      });
    return rows.flatMap((row) =>
      groupIntoWords(row, gapRatio * Math.max(...row.map((s) => s.getBBox().height)))
    );
  }
  // Splits a single line of letters into words, left to right: a new word
  // starts wherever the gap to the previous letter is wider than minGap.
  function groupIntoWords(letters, minGap) {
    const words = [];
    let previousEnd = -Infinity;
    letters
      .sort((a, b) => a.getBBox().x - b.getBBox().x)
      .forEach((s) => {
        const box = s.getBBox();
        if (box.x - previousEnd > minGap) words.push([]);
        words[words.length - 1].push(s);
        previousEnd = box.x + box.width;
      });
    return words;
  }
  // An unlit tube keeps its own hue, a little less saturated and darker --
  // opaque, so the backing panel and the facade never show through it. It's
  // drawn as a copy over the sign's glowing group, shown only while the
  // tube is off, rather than by recoloring the tube itself: the glow is a
  // drop-shadow over the whole group, so anything opaque inside it would
  // still give off a halo; only a lit tube glows.
  const LIGHT_OFF_SATURATION = 0.75;
  const LIGHT_OFF_LIGHTNESS = 0.5;
  function unlitColor(color) {
    const hsl = d3.hsl(color);
    if (isNaN(hsl.l)) return color; // "none"
    if (!isNaN(hsl.s)) hsl.s *= LIGHT_OFF_SATURATION;
    hsl.l *= LIGHT_OFF_LIGHTNESS;
    return hsl.formatRgb();
  }


  // Replaces a compound path (several "M..." subpaths, absolute commands
  // only, as Figma exports them) with one path per letter, left to right.
  // A subpath inside another one's box is that letter's counter (the hole
  // in an A, R or O) and stays in the same path, so evenodd still cuts it.
  function splitIntoLetters(path) {
    const d = path.getAttribute("d");
    if (/[a-y]/.test(d.replace(/z/gi, ""))) return [path]; // relative commands: leave as is
    const subpaths = d.split(/(?=M)/).map((part) => {
      const piece = path.cloneNode(false);
      piece.removeAttribute("id");
      piece.setAttribute("d", part);
      path.parentNode.insertBefore(piece, path);
      return { piece, box: piece.getBBox() };
    });
    const inside = (a, b) =>
      a !== b &&
      a.box.x >= b.box.x &&
      a.box.y >= b.box.y &&
      a.box.x + a.box.width <= b.box.x + b.box.width &&
      a.box.y + a.box.height <= b.box.y + b.box.height;
    const letters = subpaths.filter((a) => !subpaths.some((b) => inside(a, b)));
    subpaths.forEach((a) => {
      const outer = letters.find((b) => inside(a, b));
      if (!outer) return;
      outer.piece.setAttribute("d", outer.piece.getAttribute("d") + a.piece.getAttribute("d"));
      a.piece.remove();
    });
    path.remove();
    // Letters drawn joined (ARISTON's A and R are one outline) come out as
    // one piece about twice as wide as the rest: cut it into equal slices
    // with clip-paths, one per letter.
    const widths = letters.map((letter) => letter.box.width).sort((a, b) => a - b);
    const median = widths[Math.floor(widths.length / 2)];
    return letters
      .sort((a, b) => a.box.x - b.box.x)
      .flatMap(({ piece, box }) => {
        const count = Math.round(box.width / median);
        if (count < 2) return [piece];
        const slices = d3.range(count).map((i) => {
          const clip = document.createElementNS("http://www.w3.org/2000/svg", "clipPath");
          clip.id = `letter-clip-${++letterClipCount}`;
          clip.setAttribute("clipPathUnits", "userSpaceOnUse");
          const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
          const width = box.width / count;
          rect.setAttribute("x", box.x + i * width);
          rect.setAttribute("y", box.y - 1);
          rect.setAttribute("width", width);
          rect.setAttribute("height", box.height + 2);
          clip.appendChild(rect);
          const slice = piece.cloneNode(false);
          slice.setAttribute("clip-path", `url(#${clip.id})`);
          piece.parentNode.insertBefore(clip, piece);
          piece.parentNode.insertBefore(slice, piece);
          return slice;
        });
        piece.remove();
        return slices;
      });
  }
  let letterClipCount = 0;

  // Steps are stored as indices into sign.querySelectorAll("*") so the
  // logo wall's clones (same structure, see buildLogoWall) can replay the
  // same sequence without measuring geometry again.
  const lightSequencePlans = new Map();

  function applyLightSequences(logosGroup) {
    if (!logosGroup) return;
    logosGroup.querySelectorAll("[data-logo]").forEach((sign) => {
      const key = normalizeLogoKey(sign.dataset.logo);
      const sequence = LIGHT_SEQUENCES[key];
      const owner = sign.parentElement.closest("[data-logo]");
      if (!sequence || (owner && owner.dataset.logo === sign.dataset.logo)) return;
      const shapes = Array.from(sign.querySelectorAll("path, line, polyline, polygon, rect"));
      const steps = sequence.steps(shapes, sign);
      // copies added in drawing order, so they stack like the tubes do
      const copies = new Map();
      steps
        .flat()
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
        .forEach((tube) => copies.set(tube, addUnlitCopy(tube)));
      // indices taken after steps() and the copies, which change the tree
      const all = Array.from(sign.querySelectorAll("*"));
      const plan = steps.map((step) => ({
        tubes: step.map((s) => all.indexOf(s)),
        copies: step.map((s) => all.indexOf(copies.get(s))),
      }));
      lightSequencePlans.set(key, plan);
      playLightSequence(sign, key);
    });
  }

  // The copy sits right after the tube's .glow-unit (or the tube), in its
  // parent, with the transforms in between baked in -- over the lit tubes,
  // so an unlit letter isn't hidden behind a lit backing shape (Burghy's
  // red outline). Hidden by default (an attribute, which the logo wall's
  // clone cleanup leaves alone): with reduced motion, nothing ever goes
  // off. Logo wall clones are taken after this and carry their copies.
  function addUnlitCopy(tube) {
    // a tube outside any glowing group (YKK's illustration) has no halo to
    // escape: its copy goes right over it
    const glowUnit = tube.closest(".glow-unit") || tube;
    let layer = glowUnit.nextElementSibling;
    if (!layer || !layer.classList.contains("unlit-tubes")) {
      layer = document.createElementNS("http://www.w3.org/2000/svg", "g");
      layer.classList.add("unlit-tubes");
      glowUnit.after(layer);
    }
    const copy = tube.cloneNode(false);
    copy.removeAttribute("id");
    copy.setAttribute("opacity", "0");
    const style = getComputedStyle(tube);
    copy.setAttribute("fill", unlitColor(style.fill));
    copy.setAttribute("stroke", unlitColor(style.stroke));
    const m = glowUnit.parentNode.getCTM().inverse().multiply(tube.parentNode.getCTM());
    const wrapper = document.createElementNS("http://www.w3.org/2000/svg", "g");
    wrapper.setAttribute("transform", `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`);
    wrapper.appendChild(copy);
    layer.appendChild(wrapper);
    return copy;
  }

  // Every tube and unlit copy as a switch with its own on/off window in the
  // cycle, flipped by updateLightSequences from the page's frame loop --
  // only on the frames where its state actually changes. (Web Animations
  // on each element, the first version, kept Chrome repainting every
  // animated sign's glow on every frame: ~35 fps in 1983 instead of 60.)
  const lightSwitches = [];

  function playLightSequence(sign, key) {
    const plan = lightSequencePlans.get(key);
    if (!plan || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { cycle, offAt, onAt, blink = [] } = LIGHT_SEQUENCES[key];
    const all = sign.querySelectorAll("*");
    plan.forEach((step, i) => {
      const on = typeof onAt === "function" ? onAt(i) : onAt[i];
      const off = Array.isArray(offAt) ? offAt[i] : offAt;
      const period = blink[i] || 0;
      // the tube goes transparent while off, its unlit copy over it opaque
      step.tubes.forEach((index) =>
        lightSwitches.push({ el: all[index], cycle, on, off, period, lit: 1, unlit: 0, shown: null })
      );
      step.copies.forEach((index) =>
        lightSwitches.push({ el: all[index], cycle, on, off, period, lit: 0, unlit: 1, shown: null })
      );
    });
  }

  // t in seconds: hard on/off switches, no fade; a step with a blink
  // period spends the first half of each period on, the second off
  function updateLightSequences(t) {
    lightSwitches.forEach((s) => {
      const phase = ((t % s.cycle) + s.cycle) % s.cycle;
      // a window ending before it starts runs on across the cycle's end
      const inWindow = s.on < s.off ? phase >= s.on && phase < s.off : phase >= s.on || phase < s.off;
      const sinceOn = (phase - s.on + s.cycle) % s.cycle;
      const on = inWindow && (!s.period || sinceOn % s.period < s.period / 2);
      const value = on ? s.lit : s.unlit;
      if (value === s.shown) return;
      s.el.style.opacity = value;
      s.shown = value;
    });
  }


  // One representative color per logo -- whatever applyNeonGlow already
  // picked for its glow -- so the round timeline's arcs (see
  // radialTimeline below) can be tinted and glow the same way instead of
  // rendering as a generic, uncolored chart.
  function buildLogoAccentColorMap(logosGroup) {
    const map = new Map();
    if (!logosGroup) return map;
    Array.from(logosGroup.children).forEach((g) => {
      if (g.tagName !== "g" || !g.dataset.logo) return;
      const key = normalizeLogoKey(g.dataset.logo);
      if (map.has(key)) return;
      const unit = g.classList.contains("glow-unit") ? g : g.querySelector(".glow-unit");
      const color = unit && unit.style.getPropertyValue("--glow-color");
      if (color) map.set(key, color);
    });
    return map;
  }

  // buildLogoWall clones ~5,000+ paths across ~120 tiles -- real cost even
  // before any filter/animation is applied -- so it's deferred until
  // #logo-wall is actually about to scroll into view (with margin, so it's
  // ready just before it's reached) instead of paid by every visitor at
  // page load regardless of whether they ever scroll this far.
  function lazyBuildLogoWall(dataset, logosGroup, facadeSvgRoot) {
    const section = document.getElementById("logo-wall");
    if (!section) return;
    if (!("IntersectionObserver" in window)) {
      buildLogoWall(dataset, logosGroup, facadeSvgRoot);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        buildLogoWall(dataset, logosGroup, facadeSvgRoot);
      },
      { rootMargin: "400px" }
    );
    observer.observe(section);
  }

  // Mirrors every logo that has real artwork (one CSV row with a matching
  // SVG group) into its own small always-on tile in #logo-wall-grid,
  // roughly in order of first appearance -- a "carpet" of every sign the
  // facade ever shows, glowing and flickering exactly like the main
  // timeline since each tile is a straight clone of the glow-ready group
  // (see applyNeonGlow above), just with the year-based opacity/display it
  // inherited from the clone stripped back off. A hover tooltip surfaces
  // each sign's years and provenance/category from the CSV.
  function buildLogoWall(dataset, logosGroup, facadeSvgRoot) {
    const container = document.getElementById("logo-wall-grid");
    if (!container || !logosGroup) return;

    const svgNS = "http://www.w3.org/2000/svg";
    // Paths with no fill of their own inherit one from the facade's root
    // <svg> (carried over from the source file, see the fill/stroke/color
    // copy above) -- each tile gets its own fresh <svg>, so without these
    // same attributes those paths fall back to SVG's true default fill,
    // black, showing up as solid black shapes instead of their real color.
    const inheritedAttrs = ["fill", "stroke", "color"]
      .map((attr) => [attr, facadeSvgRoot && facadeSvgRoot.getAttribute(attr)])
      .filter(([, value]) => value !== null && value !== undefined);
    const sourcesByKey = new Map();
    Array.from(logosGroup.children).forEach((g) => {
      if (g.tagName === "g" && g.dataset.logo) {
        sourcesByKey.set(normalizeLogoKey(g.dataset.logo), g);
      }
    });

    const seen = new Set();
    const rows = [...dataset]
      .sort((a, b) => a.logoStart - b.logoStart)
      .filter((d) => {
        const key = normalizeLogoKey(d.logoName);
        if (seen.has(key) || !sourcesByKey.has(key) || !isSign(d)) return false;
        seen.add(key);
        return true;
      });

    const PAD = 0.6; // breathing room around each sign's own bbox, in its own SVG units

    rows.forEach((d) => {
      const source = sourcesByKey.get(normalizeLogoKey(d.logoName));
      const bbox = source.getBBox();
      if (bbox.width === 0 || bbox.height === 0) return;

      const clone = source.cloneNode(true);
      // the catalog's own glow, and no dimming of painted signs here
      stripSvgFilters(clone);
      uniquifyIds(clone);
      glowClone(clone, source, "catalog");
      clone.querySelectorAll("*").forEach((el) => {
        el.style.removeProperty("opacity");
        el.style.removeProperty("display");
      });
      clone.style.removeProperty("opacity");
      clone.style.removeProperty("display");

      const tileSvg = document.createElementNS(svgNS, "svg");
      tileSvg.setAttribute(
        "viewBox",
        `${bbox.x - PAD} ${bbox.y - PAD} ${bbox.width + PAD * 2} ${bbox.height + PAD * 2}`
      );
      inheritedAttrs.forEach(([attr, value]) => tileSvg.setAttribute(attr, value));
      tileSvg.appendChild(clone);

      const tile = document.createElement("div");
      tile.className = "logo-tile";
      if (container.dataset.size === "facade") {
        // sized like on the facade: one scale for every sign (px of tile
        // per facade unit), rounded to whole grid cells, so the big signs
        // stay big; capped so the dense grid still packs tightly
        const FACADE_SCALE = 1.3;
        const cols = Math.min(4, Math.max(1, Math.round((bbox.width * FACADE_SCALE) / 100)));
        const rows = Math.min(3, Math.max(1, Math.round((bbox.height * FACADE_SCALE) / 66)));
        tile.classList.add(`tile-c${cols}`, `tile-r${rows}`);
      } else {
        const aspect = bbox.width / bbox.height;
        if (aspect >= 4) tile.classList.add("tile-w3");
        else if (aspect >= 1.8) tile.classList.add("tile-w2");
        else if (aspect <= 0.7) tile.classList.add("tile-tall");
      }

      // A tooltip nested inside the tile (like an earlier version of this)
      // gets silently clipped: .logo-tile has content-visibility:auto for
      // off-screen performance, which carries implied paint containment
      // that crops anything extending past the tile's own box, hover or
      // not. The shared #timeline-tooltip (see showTimelineTooltip below)
      // lives outside any contained ancestor, so reuse that instead.
      // which sign this is, for js/analytics-bindings.js
      tile.dataset.sign = d.logoName;
      tile.addEventListener("mouseover", (event) => showTimelineTooltip(event, d));
      tile.addEventListener("mousemove", (event) => showTimelineTooltip(event, d));
      tile.addEventListener("mouseout", hideTimelineTooltip);

      tile.appendChild(tileSvg);
      container.appendChild(tile);
      playLightSequence(clone, normalizeLogoKey(d.logoName));
    });
  }

  // A cloned sign's masks, gradients, patterns and clip paths still point
  // (url(#...), href="#...") at the facade's, inside or outside the sign --
  // and those vanish with the facade whenever it's hidden (the logo wall's
  // Benetton, a masked, pattern-filled picture, went blank). So the clone
  // gets copies of whatever it points at from outside, and every id in it
  // a suffix of its own, references included.
  let cloneCount = 0;
  const REF = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;
  function refsOf(el) {
    const found = [];
    [el, ...el.querySelectorAll("*")].forEach((node) => {
      Array.from(node.attributes).forEach((attr) => {
        for (const m of attr.value.matchAll(REF)) found.push(m[1]);
        if ((attr.name === "href" || attr.name === "xlink:href") && attr.value.startsWith("#")) found.push(attr.value.slice(1));
      });
    });
    return found;
  }
  function uniquifyIds(clone) {
    const suffix = `-c${++cloneCount}`;
    // bring in what it points at from outside, and what that points at
    const own = () => new Set(Array.from(clone.querySelectorAll("[id]"), (el) => el.id));
    let defs = null;
    const queue = refsOf(clone);
    while (queue.length) {
      const id = queue.shift();
      if (own().has(id)) continue;
      const source = document.getElementById(id);
      if (!source) continue;
      if (!defs) {
        defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
        // last, so the light sequences' element indices (counted on the
        // facade's sign) still land on the same shapes
        clone.appendChild(defs);
      }
      const copy = source.cloneNode(true);
      defs.appendChild(copy);
      queue.push(...refsOf(copy));
    }
    const ids = own();
    if (!ids.size) return;
    clone.querySelectorAll("[id]").forEach((el) => (el.id += suffix));
    [clone, ...clone.querySelectorAll("*")].forEach((el) => {
      Array.from(el.attributes).forEach((attr) => {
        if (attr.value.includes("url(")) {
          el.setAttribute(attr.name, attr.value.replace(REF, (m, id) => (ids.has(id) ? `url(#${id}${suffix})` : m)));
        } else if ((attr.name === "href" || attr.name === "xlink:href") && attr.value.startsWith("#") && ids.has(attr.value.slice(1))) {
          el.setAttribute(attr.name, attr.value + suffix);
        }
      });
    });
  }

  // A single sign set into the page on its own, lit and animated like on
  // the facade: <div data-logo-figure="kores1"></div> (articolo.html).
  function buildLogoFigures(logosGroup, facadeSvgRoot) {
    if (!logosGroup) return;
    const svgNS = "http://www.w3.org/2000/svg";
    document.querySelectorAll("[data-logo-figure]").forEach((holder) => {
      const key = normalizeLogoKey(holder.dataset.logoFigure);
      const source = Array.from(logosGroup.children).find(
        (g) => g.tagName === "g" && g.dataset.logo && normalizeLogoKey(g.dataset.logo) === key
      );
      if (!source) return;
      const bbox = source.getBBox();
      const clone = source.cloneNode(true);
      // the figure's own glow, and no dimming of painted signs here
      stripSvgFilters(clone);
      uniquifyIds(clone);
      glowClone(clone, source, "figure");
      [clone, ...clone.querySelectorAll("*")].forEach((el) => {
        el.style.removeProperty("opacity");
        el.style.removeProperty("display");
      });
      const svg = document.createElementNS(svgNS, "svg");
      const PAD = 2; // room for the glow
      svg.setAttribute("viewBox", `${bbox.x - PAD} ${bbox.y - PAD} ${bbox.width + PAD * 2} ${bbox.height + PAD * 2}`);
      ["fill", "stroke", "color"].forEach((attr) => {
        const value = facadeSvgRoot && facadeSvgRoot.getAttribute(attr);
        if (value !== null && value !== undefined) svg.setAttribute(attr, value);
      });
      svg.appendChild(clone);
      holder.appendChild(svg);
      playLightSequence(clone, key);
    });
  }

  function pickAccentColor(group) {
    const counts = new Map();
    group.querySelectorAll("*").forEach((el) => {
      // stroke before fill: Array.sort is stable, so on an exact tie
      // (e.g. paglieri, where every path has both a fill and a different
      // stroke, 17-17) whichever was inserted into the map first wins --
      // checking stroke first means a tied outline color wins over a tied
      // fill color, since these signs are usually drawn as a colored neon
      // outline over a plain/dark fill, not the other way round.
      ["stroke", "fill"].forEach((attr) => {
        const value = el.getAttribute(attr);
        if (!value || value === "none" || isNeutralColor(value)) return;
        counts.set(value, (counts.get(value) || 0) + 1);
      });
    });
    if (counts.size === 0) return null;
    // a very dark color is a backing panel behind the tubes, not light
    // (cocacola1's #3F0100 would tie with its red and win): it only counts
    // when there's nothing brighter -- the same cut-off as the title
    // neons' brightColor()
    const entries = [...counts.entries()];
    const bright = entries.filter(([color]) => {
      const { r, g, b } = d3.rgb(color);
      return Math.max(r, g, b) >= 70;
    });
    return (bright.length ? bright : entries).sort((a, b) => b[1] - a[1])[0][0];
  }

  function isNeutralColor(hex) {
    const h = hex.replace("#", "").toLowerCase();
    if (!/^[0-9a-f]{3}$|^[0-9a-f]{6}$/.test(h)) return true;
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const saturation = max === 0 ? 0 : (max - min) / max;
    // near-white, near-black, and low-saturation greys aren't accent colors
    if (max > 235 && min > 200) return true;
    if (max < 45) return true;
    if (saturation < 0.12) return true;
    return false;
  }

  function updateProspetto(h) {
    fadeTextTo(document.getElementById("value"), h);
    fadeTextTo(document.getElementById("year-display"), h);
    groups.style("opacity", function () {
      if (h === null) return 0;
      const key = normalizeLogoKey(this.dataset.logo);
      return mapStart.get(key) <= h && mapEnd.get(key) >= h ? 1 : 0;
    });
    setCrowdVisible(h !== null);
  }

  const timelineCenter = { x: 500, y: 250 };

  const TIMELINE_BASE_COLOR = "#b0909d";

  function radialTimeline() {
    // Rounding each band's own thickness (never fully round, so thin outer
    // rings don't collapse into dots) softens the hard-edged sectors into
    // pill-like strokes -- same spirit as the facade signs' own rounded
    // neon tubing, applied to this abstract chart instead of lettering.
    const arc = d3.arc().cornerRadius((d) => Math.min(d.dy / 2, 3));

    // Before 1945 first appears (currentYear is null) there's no progress
    // to show yet -- treat the overlay as sitting at the very start.
    const progressYear = currentYear === null ? YEAR_START : currentYear;

    d3.selectAll(".timeBand").remove();
    d3.selectAll(".timeBand__overlay").remove();
    // redrawn on every year change: without this the grid piled up a new
    // copy of itself each time
    d3.selectAll(".timeline-grid").remove();

    // The arcs and the progress overlays each go in one layer, made once,
    // that carries the glow: the arcs are drawn in their glow colour, so
    // one filter on the layer, each shadow in the colour of what it's
    // under, glows every arc in its own -- one filter computed per year
    // change, never redefined, instead of one per arc (hundreds, all
    // redrawn on every change of year).
    const timelineSvg = d3.select("#timelineSvg");
    if (timelineSvg.empty()) return;
    const glow = svgFilter("glow-timeline", (f) => appendShadows(f, GLOW_LAYERS.catalog, null));
    let bandsLayer = timelineSvg.select("g.timeBands");
    if (bandsLayer.empty()) {
      bandsLayer = timelineSvg.append("g").attr("class", "timeBands").style("filter", glow);
      timelineSvg.append("g").attr("class", "timeBandOverlays").style("filter", glow);
    }
    const overlaysLayer = timelineSvg.select("g.timeBandOverlays");

    const signs = dataset.filter(isSign);
    const timelineBands = timeline(signs);
    const overlayBands = timeline(signs);

    const angleScale = d3
      .scaleLinear()
      .domain([0, YEAR_SPAN])
      .range([0, 1.5 * Math.PI]);

    timelineBands.forEach(function (d) {
      d.startAngle = angleScale(d.logoStart - YEAR_START);
      d.endAngle = angleScale(d.logoEnd - YEAR_START);
      d.y = d.y + 50;
      // Same accent color as this sign's own glow on the facade/logo wall,
      // so this chart reads as "the same signs" rather than a generic plot.
      d.color = logoAccentColor.get(normalizeLogoKey(d.logoName)) || TIMELINE_BASE_COLOR;
    });

    overlayBands.forEach(function (d) {
      d.startAngle = angleScale(d.logoStart - YEAR_START);
      d.endAngle = angleScale(progressYear - YEAR_START);
      d.y = d.y + 50;
      d.color = logoAccentColor.get(normalizeLogoKey(d.logoName)) || TIMELINE_BASE_COLOR;
    });

    // under the arcs
    const timelineGrid = timelineSvg
      .insert("g", "g.timeBands")
      .classed("timeline-grid", true)
      .attr(
        "transform",
        `translate(${timelineCenter.x},${timelineCenter.y})`
      );

    // every ten years from 1949, and the last year, 1999
    const gridData = [4, 14, 24, 34, 44, YEAR_SPAN];

    timelineGrid
      .selectAll(".gridline")
      .data(gridData)
      .enter()
      .append("line")
      .attr("class", "gridLine")
      .attr("x1", 0)
      .attr("y1", -255)
      .attr("x2", 0)
      .attr("y2", -260)
      .attr("transform", (d) => `rotate(${angleScale(d) * (180 / Math.PI)})`)
      .style("stroke", "white");

    // a thin white radius at the current year, under the arcs (the grid
    // is drawn before them)
    timelineGrid
      .append("line")
      .attr("class", "yearLine")
      .attr("x1", 0)
      .attr("y1", 0)
      .attr("x2", 0)
      .attr("y2", -260)
      .attr("transform", `rotate(${angleScale(progressYear - YEAR_START) * (180 / Math.PI)})`)
      .style("stroke", "white")
      .style("stroke-width", 0.6)
      .style("stroke-opacity", 0.7);

    // the year at each tick, just outside it
    const LABEL_RADIUS = 278;
    timelineGrid
      .selectAll(".gridLabel")
      .data(gridData)
      .enter()
      .append("text")
      .attr("class", "gridLabel")
      .attr("x", (d) => LABEL_RADIUS * Math.sin(angleScale(d)))
      .attr("y", (d) => -LABEL_RADIUS * Math.cos(angleScale(d)))
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "middle")
      .attr("font-size", 9)
      .style("fill", "white")
      .text((d) => YEAR_START + d);

    bandsLayer
      .selectAll(".timeBand")
      .data(timelineBands)
      .enter()
      .append("path")
      .attr("class", "timeBand")
      .attr("transform", `translate(${timelineCenter.x},${timelineCenter.y})`)
      .attr("d", function (d) {
        return arc.innerRadius(d.y).outerRadius(d.y + d.dy)(d);
      })
      .style("fill", (d) => d.color)
      .style("--glow-color", (d) => d.color)
      .on("mouseover", function (event, d) {
        d3.select(this).style("stroke", "#fff").style("stroke-width", 1);
        showTimelineTooltip(event, d);
      })
      .on("mousemove", function (event, d) {
        showTimelineTooltip(event, d);
      })
      .on("mouseout", function () {
        d3.select(this).style("stroke", null).style("stroke-width", null);
        hideTimelineTooltip();
      });

    overlaysLayer
      .selectAll(".timeBand__overlay")
      .data(overlayBands)
      .enter()
      .append("path")
      .attr("class", "timeBand__overlay")
      .attr("transform", `translate(${timelineCenter.x},${timelineCenter.y})`)
      .attr("d", function (d) {
        return arc.innerRadius(d.y).outerRadius(d.y + d.dy)(d);
      })
      .style("fill", (d) => d.color)
      .style("--glow-color", (d) => d.color)
      // Lets hover/tooltip pass through to the .timeBand underneath even
      // over the portion an overlay currently covers, so the hit area for
      // a sign's tooltip is always its full lifespan arc, not just
      // whatever's left unprogressed.
      .style("pointer-events", "none")
      .style("display", (d) => {
        if (d.logoStart <= progressYear && d.logoEnd >= progressYear) {
          return "block";
        } else {
          return "none";
        }
      });
  }

  const timelineTooltip = document.getElementById("timeline-tooltip");
  // shared by the round timeline and the logo wall, so it lives at the top
  // of the page: inside the timeline's sticky column it was painted under
  // everything that comes after it (the logo wall's tiles)
  if (timelineTooltip) document.body.appendChild(timelineTooltip);

  function showTimelineTooltip(event, d) {
    if (!timelineTooltip) return;
    timelineTooltip.innerHTML = "";
    const nameEl = document.createElement("strong");
    // logos.csv's label column: the name as the reader sees it
    nameEl.textContent = d.label || d.logoName;
    const yearsEl = document.createElement("div");
    yearsEl.textContent = d.logoStart === d.logoEnd ? `${d.logoStart}` : `${d.logoStart}–${d.logoEnd}`;
    timelineTooltip.appendChild(nameEl);
    timelineTooltip.appendChild(yearsEl);
    // "ita"/"est" read as words, and the category capitalized as in the
    // article's treemap
    const origin = { ita: "Italia", est: "Estero" }[d.provenienza] || d.provenienza;
    const category = d.categoria ? d.categoria.charAt(0).toUpperCase() + d.categoria.slice(1) : "";
    const provenance = [origin, category].filter(Boolean).join(" · ");
    if (provenance) {
      const provEl = document.createElement("div");
      provEl.textContent = provenance;
      timelineTooltip.appendChild(provEl);
    }
    timelineTooltip.style.left = `${event.clientX}px`;
    timelineTooltip.style.top = `${event.clientY - 12}px`;
    timelineTooltip.style.opacity = "1";
  }

  function hideTimelineTooltip() {
    if (timelineTooltip) timelineTooltip.style.opacity = "0";
  }

  radialTimeline();

  // For pages that drive the year themselves (articolo.html's scrollytelling,
  // see js/article.js): set the year on the facade, the timeline and the
  // slider together, the same way the song's clock does (syncYearToClock).
  // The song, while it plays, owns the year -- isPlaying() lets the page
  // stand aside instead of fighting it.
  window.duomoLights = {
    setYear(year) {
      if (moving || year === currentYear) return;
      currentYear = year;
      updateProspetto(currentYear);
      radialTimeline();
      if (year !== null) slider.value(year);
    },
    isPlaying: () => moving,
    // each sign's glow color (normalized key -> CSS color), filled once
    // the facade SVG has loaded (the "duomolights:colors" event)
    accentColor: (name) => logoAccentColor.get(normalizeLogoKey(name)),
  };
  document.dispatchEvent(new CustomEvent("duomolights:ready"));

  // Set up scrollama (not while rendering: its step previews would set
  // a year of their own), nor on pages without these steps (articolo.html
  // drives the year itself, see window.duomoLights above)
  if (scroller && !RENDER && document.querySelector("#scrolly .scroll-p")) scroller
    .setup({
      step: "#scrolly .scroll-p",
      offset: 0.75,
    })
    .onStepEnter(handleStepEnter);

  // On step enter
  function handleStepEnter(response) {
    if (response.index === 0) {
      currentYear = 1989;
      updateProspetto(currentYear);
      radialTimeline();
    }
    if (response.index === 1) {
      currentYear = startYear;
      updateProspetto(startYear);
      radialTimeline();
    }
  }
});

function type(d) {
  d.logoStart = +d.logoStart;
  d.logoEnd = +d.logoEnd;
  return d;
}

// Briefly fades an element's text out, swaps it, then fades back in, so
// the year caption/readout and the karaoke line read as a soft crossfade
// instead of a hard cut. Matches the opacity transition duration declared
// in CSS for these elements. No-ops when the text isn't actually changing,
// since callers (a ~3s year cadence, a timeupdate firing many times a
// second) call this far more often than the displayed value changes.
const TEXT_FADE_MS = 150;
// One swap in flight per element: callers may ask every frame (the karaoke
// and captions follow the storyboard clock), so a repeat of the pending
// text is a no-op and a different one replaces it -- otherwise each call
// would queue its own timeout and they'd fire in a row, flashing old and
// new text back and forth.
const pendingTextFade = new WeakMap();

function fadeTextTo(el, text) {
  const next = text === null ? "" : String(text);
  const pending = pendingTextFade.get(el);
  if (pending && pending.target === next) return;
  // retargeting mid-dip keeps the dip's own end time instead of starting a
  // fresh one, so the new text isn't held back any longer than the old was
  let delay = TEXT_FADE_MS;
  if (pending) {
    clearTimeout(pending.timer);
    pendingTextFade.delete(el);
    delay = Math.max(0, pending.due - performance.now());
  }
  if (el.textContent === next) {
    // asked back to what's already there mid-dip: just undo the dip
    el.style.opacity = 1;
    return;
  }
  // Nothing on screen to fade out (e.g. 1945's caption arriving from blank):
  // skip the dip and fade the new text straight in, so it starts on the
  // same frame as everything else instead of TEXT_FADE_MS late.
  if (el.textContent === "") {
    el.textContent = next;
    el.style.opacity = 1;
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: TEXT_FADE_MS, easing: "ease" });
    return;
  }
  el.style.opacity = 0;
  const timer = setTimeout(() => {
    pendingTextFade.delete(el);
    el.textContent = next;
    el.style.opacity = 1;
  }, delay);
  pendingTextFade.set(el, { target: next, timer, due: performance.now() + delay });
}

function parseSrtTime(t) {
  const [, h, m, s, ms] = t.match(/(\d+):(\d+):(\d+),(\d+)/).map(Number);
  return h * 3600 + m * 60 + s + ms / 1000;
}

function parseSrt(text) {
  return text
    .trim()
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const lines = block.split(/\r?\n/);
      const [startStr, endStr] = lines[1].split("-->").map((s) => s.trim());
      return {
        start: parseSrtTime(startStr),
        end: parseSrtTime(endStr),
        text: lines.slice(2).join("\n"),
      };
    });
}

// Drives #karaoke-line. While the storyboard runs, its frame loop calls
// showAt() every frame with the song's position, so each line lands on its
// cue to the frame. The song's own timeupdate is only a fallback for when
// it isn't -- that event fires just ~4 times a second, so on its own every
// line could show up to a quarter of a second late.
function setUpKaraoke(song, load = true) {
  const karaokeLine = document.getElementById("karaoke-line");
  let cues = [];
  let lastDrivenAt = -Infinity;
  function showAt(t) {
    lastDrivenAt = performance.now();
    showCueAt(t);
  }
  function showCueAt(t) {
    const cue = cues.find((c) => t >= c.start && t <= c.end);
    fadeTextTo(karaokeLine, cue ? cue.text : "");
  }
  if (!load) return { showAt, ready: Promise.resolve() };
  const ready = fetch("karaoke.srt" + CACHE_BUST)
    .then((response) => response.text())
    .then((text) => {
      cues = parseSrt(text);
      song.addEventListener("timeupdate", () => {
        if (performance.now() - lastDrivenAt > 500) showCueAt(song.currentTime);
      });
    });
  return { showAt, ready };
}
