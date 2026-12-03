"use strict";

// articolo.html: the article's own scrollytelling around the viz. The facade,
// logo wall and round timeline are drawn by js/duomoLights.js; this file only
// decides which year they show (through window.duomoLights.setYear) as the
// reader scrolls, and runs the parts that are the article's alone (gallery,
// lightbox, top bar).

// Archive photos in img/gallery, named <year>-<n>.jpg, with their pixel size
// (w, h): set on the <img>, it lets the page keep their space before they
// load, so nothing below moves (an anchor jump landed short). Captions to be
// written.
const GALLERY = [
  { src: "1946-01.jpg", w: 640, h: 617, year: 1946, caption: "" },
  { src: "1948-02.jpg", w: 1134, h: 738, year: 1948, caption: "" },
  { src: "1949-03.jpg", w: 734, h: 767, year: 1949, caption: "" },
  { src: "1950-04.jpg", w: 1570, h: 1095, year: 1950, caption: "" },
  { src: "1951-05.jpg", w: 1024, h: 718, year: 1951, caption: "Sul set di Miracolo a Milano" },
  { src: "1951-06.jpg", w: 340, h: 254, year: 1951, caption: "" },
  { src: "1954-07.jpg", w: 1024, h: 691, year: 1954, caption: "" },
  { src: "1956-08.jpg", w: 800, h: 499, year: 1956, caption: "" },
  { src: "1960-09.jpg", w: 1148, h: 600, year: 1960, caption: "" },
  { src: "1961-10.jpg", w: 869, h: 660, year: 1961, caption: "" },
  { src: "1969-11.jpg", w: 1280, h: 853, year: 1969, caption: "" },
  { src: "1975-12.jpg", w: 1280, h: 803, year: 1975, caption: "" },
  { src: "1979-13.jpg", w: 1546, h: 993, year: 1979, caption: "" },
  { src: "1980-14.jpg", w: 1024, h: 693, year: 1980, caption: "" },
  { src: "1985-15.jpg", w: 1600, h: 1062, year: 1985, caption: "" },
  { src: "1990-16.jpg", w: 1024, h: 682, year: 1990, caption: "" },
  { src: "1994-17.jpg", w: 552, h: 364, year: 1994, caption: "" },
  { src: "1996-18.jpg", w: 1600, h: 1060, year: 1996, caption: "" },
];

// The few photos shown, without text, right after the intro (indices into GALLERY).
const GALLERY_STRIP = [1, 4, 6, 10, 11, 13, 15, 17];

// duomoLights.js sets its API up once logos.csv has loaded; anything that
// needs it waits for this.
const lightsReady = new Promise((resolve) => {
  if (window.duomoLights) resolve(window.duomoLights);
  else document.addEventListener("duomolights:ready", () => resolve(window.duomoLights), { once: true });
});

// ...and the facade's signs exist only once its SVG has loaded too
// ("duomolights:colors"); a year set before that would find no signs.
const facadeReady = new Promise((resolve) =>
  document.addEventListener("duomolights:colors", resolve, { once: true })
);

// only the latest year asked for is applied once everything is ready
let wantedYear;
function setYear(year) {
  wantedYear = year;
  Promise.all([lightsReady, facadeReady]).then(([lights]) => lights.setYear(wantedYear));
}

/// The facade behind the page ///

// One facade, fixed behind the whole page. Each [data-backdrop] element says
// how it should look while that element is in the middle of the screen:
// "on" (sharp), "blur" (blurred, under text panels), "dark" (still, its
// signs switched off) or "off" (gone). Those
// with data-autoplay also let the years run on their own, so the facade is
// alive at the top of the page before the reader drives it.
const AUTOPLAY_FROM = 1950;
const AUTOPLAY_TO = 1999;
const AUTOPLAY_STEP_MS = 1400;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
let autoplayTimer = null;
let autoplayYear = 1978;

function setAutoplay(on) {
  if (on === !!autoplayTimer) return;
  if (!on) {
    clearInterval(autoplayTimer);
    autoplayTimer = null;
    return;
  }
  setYear(autoplayYear);
  if (reduceMotion) {
    autoplayTimer = true;
    return;
  }
  autoplayTimer = setInterval(() => {
    autoplayYear = autoplayYear >= AUTOPLAY_TO ? AUTOPLAY_FROM : autoplayYear + 1;
    setYear(autoplayYear);
  }, AUTOPLAY_STEP_MS);
}

// The switch-off itself (1973, 1999): the signs go grey and dim --
// grayscale(1) brightness(0.22) -- in a 0.9 s fade with CSS's "ease" curve,
// and back. It used to be a CSS filter transition on #Logos, which WebKit
// (Safari, every browser on iPhone) doesn't draw on an element inside an
// SVG: on phones the signs stayed lit. Here it is the same two steps as an
// SVG filter (a saturation matrix, then a linear brightness) whose amounts
// follow the same curve, frame by frame, only while the fade runs; at rest
// on the lit side #Logos has no filter at all. A fade reversed half-way
// goes back from where it is, in the time the distance needs, as a CSS
// transition does.
const DIM_MS = 900;
const DIM_BRIGHTNESS = 0.22;
let dimValue = 0; // 0 lit .. 1 switched off
let dimTarget = 0;
let dimFrame = 0;
let dimNodes = null;

// CSS's cubic-bezier(x1, y1, x2, y2) as a function of time (0..1)
function cubicBezier(x1, y1, x2, y2) {
  const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  const slope = (a, b, t) => 3 * a * (1 - t) ** 2 + 6 * (b - a) * t * (1 - t) + 3 * (1 - b) * t * t;
  return (x) => {
    if (x <= 0 || x >= 1) return Math.min(1, Math.max(0, x));
    let t = x;
    for (let i = 0; i < 8; i++) {
      const d = slope(x1, x2, t);
      if (Math.abs(d) < 1e-6) break;
      t -= (at(x1, x2, t) - x) / d;
    }
    return at(y1, y2, Math.min(1, Math.max(0, t)));
  };
}
const dimEase = cubicBezier(0.25, 0.1, 0.25, 1); // "ease"

function paintDim(value) {
  const logos = document.getElementById("Logos");
  if (!logos) return;
  if (value <= 0) {
    setSvgFilter(logos, "");
    return;
  }
  if (!dimNodes) {
    const nodes = { slopes: [] };
    nodes.url = svgFilter("facade-switched-off", (f) => {
      nodes.grey = document.createElementNS(SVG_NS, "feColorMatrix");
      nodes.grey.setAttribute("type", "saturate");
      const dim = document.createElementNS(SVG_NS, "feComponentTransfer");
      ["R", "G", "B"].forEach((ch) => {
        const fn = document.createElementNS(SVG_NS, "feFunc" + ch);
        fn.setAttribute("type", "linear");
        dim.appendChild(fn);
        nodes.slopes.push(fn);
      });
      f.append(nodes.grey, dim); // grayscale, then brightness: CSS's order
    });
    dimNodes = nodes;
  }
  dimNodes.grey.setAttribute("values", String(+(1 - value).toFixed(4)));
  const slope = String(+(1 - (1 - DIM_BRIGHTNESS) * value).toFixed(4));
  dimNodes.slopes.forEach((fn) => fn.setAttribute("slope", slope));
  setSvgFilter(logos, dimNodes.url);
}

// on: switched off. instant: no fade (the facade just appeared)
function setFacadeDim(on, instant = false) {
  const target = on ? 1 : 0;
  if (target === dimTarget && !instant) return;
  dimTarget = target;
  cancelAnimationFrame(dimFrame);
  dimFrame = 0;
  const from = dimValue;
  const duration = DIM_MS * Math.abs(target - from);
  if (instant || duration < 1) {
    dimValue = target;
    paintDim(dimValue);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    dimValue = from + (target - from) * dimEase(t);
    paintDim(dimValue);
    dimFrame = t < 1 ? requestAnimationFrame(step) : 0;
  };
  dimFrame = requestAnimationFrame(step);
}

// the facade appears already in its zone's state, as a new element took
// its CSS state at once before
facadeReady.then(() => setFacadeDim(document.body.classList.contains("facade-off"), true));

// The zone is read from where the zones actually are, not from the order
// of the observer's reports: a page that opens in a frame still sizing
// itself (the artifact viewer) got every zone reported at once, and the last
// one -- a blurred one -- stuck until the first scroll.
const zones = Array.from(document.querySelectorAll("[data-backdrop]")).filter((el) => el !== document.body);
let currentZone = null;

function applyZone(zone) {
  if (zone === currentZone) return;
  currentZone = zone;
  const mode = zone.dataset.backdrop;
  document.body.dataset.backdrop = mode;
  // the switched-off look stays on while the facade fades away ("off"),
  // so it doesn't light up again for a moment on its way out; only a
  // zone that shows it lit ("on", "blur") turns it back on
  if (mode === "dark") document.body.classList.add("facade-off");
  else if (mode !== "off") document.body.classList.remove("facade-off");
  setFacadeDim(document.body.classList.contains("facade-off"));
  setAutoplay(zone.hasAttribute("data-autoplay"));
  // a zone pinned to one year (the signs switched off in 1973)
  if (zone.dataset.year) setYear(+zone.dataset.year);
}

// the zone under the middle of the screen; nested zones (the walk's steps
// inside #viz) come later in the page, so the last match is the innermost
function updateZone() {
  if (!innerHeight) return;
  const middle = innerHeight / 2;
  let found = null;
  zones.forEach((zone) => {
    const rect = zone.getBoundingClientRect();
    if (rect.top <= middle && rect.bottom > middle) found = zone;
  });
  if (found) applyZone(found);
}

// the observer only says when to look again, as do resizes
const zoneObserver = new IntersectionObserver(updateZone, { rootMargin: "-50% 0px -50% 0px" });
zones.forEach((zone) => zoneObserver.observe(zone));
addEventListener("resize", updateZone);
addEventListener("load", updateZone);
setAutoplay(true);
updateZone();

// The year slider shows only while the reader's own step is on screen.
const dockStep = document.querySelector("[data-dock]");
if (dockStep) {
  new IntersectionObserver(
    (entries) => {
      document.body.classList.toggle("show-dock", entries[0].isIntersecting);
      dockStep.classList.toggle("is-active", entries[0].isIntersecting);
    },
    { rootMargin: "-30% 0px -30% 0px" }
  ).observe(dockStep);
}

/// Facade steps ///

// Each .step[data-year] sets its year when it crosses the middle of the
// screen; an empty data-year is the dark piazza before 1945.
const steps = document.querySelectorAll("#viz .step[data-year]");
const stepObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      steps.forEach((s) => s.classList.toggle("is-active", s === entry.target));
      const year = entry.target.dataset.year;
      setYear(year === "" ? null : +year);
    });
  },
  { rootMargin: "-50% 0px -50% 0px" }
);
steps.forEach((step) => stepObserver.observe(step));

// "N insegne accese" on each step card, counted from the same CSV, the
// one request js/duomoLights.js already made (LOGOS_CSV)
LOGOS_CSV.then((rows) => {
  // isSign (js/duomoLights.js) leaves out the rows that aren't signs
  const logos = rows.filter((d) => d.logoStart && d.logoEnd && isSign(d));
  document.querySelectorAll("[data-total-logos]").forEach((el) => (el.textContent = logos.length));
  steps.forEach((step) => {
    const year = +step.dataset.year;
    const count = step.querySelector("[data-active-count]");
    if (!count) return;
    count.textContent = logos.filter((d) => +d.logoStart <= year && +d.logoEnd >= year).length;
  });
  drawTreemap(logos);
});

/// Categories treemap ///

// logos.csv's categoria values are already the article's own words
function categoryLabel(cat) {
  return cat ? cat.charAt(0).toUpperCase() + cat.slice(1) : "Da classificare";
}
// Each category has a color of its own -- its tube, its cells, its name,
// its legend entry -- taken from the neon of the signs themselves, at full
// strength (the glow colors on the facade), one per category.
const UNCLASSIFIED_COLOR = "#8a8a96";
const CATEGORY_COLORS = {
  liquori: "#FF0000",
  "abbigliamento e moda": "#FFB300",
  tecnologia: "#299BFF",
  bibite: "#FFFF00",
  salute: "#00DF91",
  ufficio: "#FF17E0",
  banche: "#0037E8",
  alimentari: "#FF4800",
  locali: "#FF0084",
  bellezza: "#D8A6A6",
  elettrodomestici: "#FFFFFF",
  media: "#F8E3AA",
  formazione: "#9BBDD9",
  assicurazioni: "#446BC1",
  arredamento: "#EABF11",
  viaggi: "#59B1FE",
};
// a sign's name as the reader sees it: logos.csv's label column
function signLabel(logo) {
  return logo.label || logo.logoName;
}

// "1951–1979", or just "1951" for a sign that lasted a single year
function signYears(logo) {
  return +logo.logoStart === +logo.logoEnd ? `${logo.logoStart}` : `${logo.logoStart}–${logo.logoEnd}`;
}

// half the gap between two cells of a category, the room between a
// category's tube and its cells, and the gap between two categories
const LEAF_GAP = 1.5;

// The treemap's glow, [CSS blur radius, opacity] as the CSS rules had it,
// as SVG filters (glowing in the colour of what they're under, like the
// tubes and cells, drawn in their category's colour; the names, white,
// glow in it at 70%): see "Glow and dimming as SVG filters" in
// js/duomoLights.js. One definition per tube (its region fitted to it), one
// for every cell (all the same size), one per colour for the names; made
// once, their regions updated when the treemap is laid out again.
const TREEMAP_GLOW = {
  tube: [[2, 1], [9, 1]],
  leaf: [[1, 1], [4, 1]],
  name: [[5, 0.7]],
};
const TUBE_MARGIN = 4;
const CATEGORY_GAP = 10;

// The treemap with square cells: every sign is one square, the same size
// everywhere, and each category a block of them (its last row may be
// short). Like a treemap read from the top left, the blocks go in rows,
// biggest first: each row is as tall as suits its first category, and once
// a row's big blocks are in, the smaller categories that follow stack in
// columns at its end, so the smallest end up at the bottom right. Sizes in
// pixels; cell is a square's side.
// Returns { blocks: [{ cat, x, y, w, rows }], height }.
function packCategories(categories, width, cell) {
  const blockW = (cols) => cols * cell + 2 * TUBE_MARGIN;
  const blockH = (rows) => rows * cell + 2 * TUBE_MARGIN;

  // one row of the given height (in cells), filled from the categories
  // left; returns its stacks and how well it fills
  function fillRow(left, rows) {
    const rowH = blockH(rows);
    const stacks = [];
    let x = 0;
    const taken = [];
    for (const cat of left) {
      const small = cat.n <= rows;
      // a small one first looks for room under a stack already in the row,
      // the latest first, as a block no wider than the stack
      if (small) {
        const into = stacks
          .slice()
          .reverse()
          .find((st) => {
            const cols = Math.min(st.cols, Math.ceil(Math.sqrt(cat.n)));
            return st.used + CATEGORY_GAP + blockH(Math.ceil(cat.n / cols)) <= rowH + 0.5;
          });
        if (into) {
          const cols = Math.min(into.cols, Math.ceil(Math.sqrt(cat.n)));
          const r = Math.ceil(cat.n / cols);
          into.blocks.push({ cat, cols, rows: r });
          into.used += CATEGORY_GAP + blockH(r);
          taken.push(cat);
          continue;
        }
      }
      // or a new stack: as narrow as the row's height allows, or, for a
      // small one, two cells wide at most, so others fit below it
      const cols = small ? Math.min(cat.n, 2) : Math.ceil(cat.n / rows);
      const w = blockW(cols);
      if (x + (stacks.length ? CATEGORY_GAP : 0) + w > width + 0.5) {
        if (!small) break; // a big one that doesn't fit: next row
        continue;
      }
      x += (stacks.length ? CATEGORY_GAP : 0) + w;
      const r = Math.ceil(cat.n / cols);
      stacks.push({ cols, blocks: [{ cat, cols, rows: r }], used: blockH(r) });
      taken.push(cat);
    }
    const emptyCells = d3.sum(stacks, (st) => d3.sum(st.blocks, (b) => b.rows * b.cols - b.cat.n));
    // how far the blocks are from square, weighted by their signs
    const elongation = d3.sum(stacks, (st) => d3.sum(st.blocks, (b) => b.cat.n * Math.abs(Math.log(b.cols / b.rows))));
    return { rows, stacks, taken, slack: (width - x) / width, emptyCells, elongation };
  }


  // every way of cutting the categories into rows, each row's height
  // chosen for the most compact whole, not just for itself: a row that
  // leaves the small ones no room would push them into a row of their own
  const memo = new Map();
  function solve(left) {
    if (!left.length) return { rows: [], cost: -CATEGORY_GAP };
    const key = left.map((c) => c.cat).join("|");
    if (memo.has(key)) return memo.get(key);
    let best = null;
    const first = left[0];
    for (let rows = 1; rows <= Math.min(10, first.n); rows++) {
      if (blockW(Math.ceil(first.n / rows)) > width) continue;
      const row = fillRow(left, rows);
      if (!row.taken.length) continue;
      const rest = solve(left.filter((c) => !row.taken.includes(c)));
      if (!rest) continue;
      // height, then few empty cells and blocks near square
      const cost = blockH(rows) + CATEGORY_GAP + rest.cost + row.emptyCells * cell * 0.05 + row.elongation * cell * 0.06;
      if (!best || cost < best.cost) best = { rows: [row, ...rest.rows], cost };
    }
    memo.set(key, best);
    return best;
  }
  const solved = solve(categories);
  if (!solved) return null;

  const blocks = [];
  let y = 0;
  solved.rows.forEach((row) => {
    let x = 0;
    row.stacks.forEach((st) => {
      let sy = y;
      st.blocks.forEach((b) => {
        blocks.push({ cat: b.cat, x, y: sy, w: b.cols, rows: b.rows });
        sy += blockH(b.rows) + CATEGORY_GAP;
      });
      x += blockW(st.cols) + CATEGORY_GAP;
    });
    y += blockH(row.rows) + CATEGORY_GAP;
  });
  const height = d3.max(blocks, (b) => b.y + blockH(b.rows));
  return { blocks, height };
}

function drawTreemap(logos) {
  const container = document.getElementById("treemap");
  const tooltip = document.getElementById("treemap-tooltip");
  if (!container) return;

  // categories by number of signs, signs by first year; the unclassified
  // block follows its equals but always comes before the two-sign ones
  const rank = (c) => (c.cat === "" ? Math.max(c.n - 0.5, 2.5) : c.n);
  const categories = Array.from(d3.group(logos, (d) => d.categoria || ""), ([cat, items]) => ({
    cat,
    n: items.length,
    color: CATEGORY_COLORS[cat] || UNCLASSIFIED_COLOR,
    items: items.slice().sort((a, b) => a.logoStart - b.logoStart || a.logoEnd - b.logoEnd),
  })).sort((a, b) => rank(b) - rank(a));

  // only categories big enough get their name drawn inside; the legend
  // under the treemap lists them all (thresholds set per width in render)
  let minLabelW = 130;
  let minLabelH = 110;
  const legend = d3.select(container).append("ul").attr("class", "tm-legend");

  function render() {
    const style = getComputedStyle(container);
    const width = container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const small = width < 600;
    // the shape to aim for (width / height): wide on screens, tall on phones
    const aim = small ? 1 / 1.7 : 1 / 0.56;
    minLabelW = small ? 96 : 130;
    minLabelH = small ? 70 : 90;

    // of the square sizes whose packing comes near the aimed shape, the one
    // that fills its rectangle best
    let packed = null;
    let cell = 0;
    const target = width / aim;
    for (let c = width / 5; c > 6; c *= 0.97) {
      const p = packCategories(categories, width, c);
      if (!p || p.height > target * 1.08) continue;
      if (p.height < target * 0.8) break;
      const used = d3.sum(p.blocks, (b) => (b.w * c + 2 * TUBE_MARGIN) * (b.rows * c + 2 * TUBE_MARGIN));
      p.fill = used / (width * p.height);
      if (!packed || p.fill > packed.fill) {
        packed = p;
        cell = c;
      }
    }
    const height = Math.ceil(packed.height);

    // blocks and cells in pixels, in the categories' own order (for the
    // stagger of the switch-on)
    const blocks = packed.blocks.map((b) => ({
      ...b.cat,
      x0: b.x,
      y0: b.y,
      x1: b.x + b.w * cell + 2 * TUBE_MARGIN,
      y1: b.y + b.rows * cell + 2 * TUBE_MARGIN,
      cells: b.cat.items.map((logo, i) => ({
        logo,
        x: b.x + TUBE_MARGIN + (i % b.w) * cell,
        y: b.y + TUBE_MARGIN + Math.floor(i / b.w) * cell,
      })),
    }));
    const hasLabel = (d) => d.x1 - d.x0 > minLabelW && d.y1 - d.y0 > minLabelH;

    const svg = d3
      .select(container)
      .selectAll("svg")
      .data([null])
      .join((enter) => enter.insert("svg", ".tm-legend"))
      .attr("viewBox", `0 0 ${width} ${height}`);

    const cats = svg
      .selectAll("g.tm-cat")
      .data(blocks, (d) => d.cat)
      .join("g")
      .attr("class", "tm-cat")
      .style("--c", (d) => d.color)
      .style("--i", (d, i) => i);

    cats.selectAll("*").remove();
    cats
      .append("rect")
      .attr("class", "tm-tube")
      .attr("x", (d) => d.x0)
      .attr("y", (d) => d.y0)
      .attr("width", (d) => d.x1 - d.x0)
      .attr("height", (d) => d.y1 - d.y0)
      .attr("rx", 10)
      .each(function (d, i) {
        // the stroke (2.5) reaches a little past the rectangle
        const reach = glowReach(TREEMAP_GLOW.tube) + 2;
        const url = svgFilter(`tm-tube-${i}`, (f) => appendShadows(f, TREEMAP_GLOW.tube, null), {
          x: d.x0 - reach,
          y: d.y0 - reach,
          width: d.x1 - d.x0 + 2 * reach,
          height: d.y1 - d.y0 + 2 * reach,
        });
        setSvgFilter(this, url);
      });

    // every cell is the same square: one region, in fractions of it
    const leafSide = Math.max(1, cell - 2 * LEAF_GAP);
    const leafReach = (glowReach(TREEMAP_GLOW.leaf) + 1) / leafSide;
    const leafGlow = svgFilter("tm-leaf", (f) => appendShadows(f, TREEMAP_GLOW.leaf, null), {
      units: "box",
      x: -leafReach,
      y: -leafReach,
      width: 1 + 2 * leafReach,
      height: 1 + 2 * leafReach,
    });

    cats
      .selectAll("rect.tm-leaf")
      .data((d) => d.cells.map((c) => ({ ...c, category: d })))
      .join("rect")
      .attr("class", "tm-leaf")
      .style("--lc", (d) => d.category.color)
      // the gap between cells drawn as the same inset on every side, so
      // every square is the same
      .attr("x", (d) => d.x + LEAF_GAP)
      .attr("y", (d) => d.y + LEAF_GAP)
      .attr("width", Math.max(0, cell - 2 * LEAF_GAP))
      .attr("height", Math.max(0, cell - 2 * LEAF_GAP))
      .attr("rx", 3)
      .each(function () {
        setSvgFilter(this, leafGlow);
      })
      .on("mousemove", (event, d) => {
        tooltip.innerHTML =
          `<strong>${signLabel(d.logo)}</strong><br>` + `${categoryLabel(d.category.cat)} · ${signYears(d.logo)}`;
        // kept clear of the screen edges (it's centred on the pointer)
        tooltip.style.left = Math.min(innerWidth - 170, Math.max(170, event.clientX)) + "px";
        tooltip.style.top = event.clientY + "px";
        tooltip.style.opacity = "1";
      })
      .on("mouseleave", () => (tooltip.style.opacity = "0"));

    // names sit over the cells, never in a strip that would take area
    const labelled = cats.filter(hasLabel);
    labelled
      .append("text")
      .attr("class", "tm-name")
      .attr("x", (d) => d.x0 + 14)
      .attr("y", (d) => d.y0 + (small ? 27 : 32))
      .text((d) => categoryLabel(d.cat))
      .each(function (d) {
        // a word, ~20-30 units tall and 60 or more wide: room for the glow
        // (16 units) in fractions of it
        const url = svgFilter(`tm-name-${d.color.replace("#", "")}`, (f) => appendShadows(f, TREEMAP_GLOW.name, d.color), {
          units: "box",
          x: -0.3,
          y: -0.8,
          width: 1.6,
          height: 2.6,
        });
        setSvgFilter(this, url);
      });
    labelled
      .append("text")
      .attr("class", "tm-count")
      .attr("x", (d) => d.x0 + 15)
      .attr("y", (d) => d.y0 + (small ? 42 : 50))
      .text((d) => `${d.n} INSEGNE`);
    // a name longer than its block is left to the legend
    labelled.each(function (d) {
      if (this.querySelector(".tm-name").getComputedTextLength() > d.x1 - d.x0 - 28) {
        d3.select(this).selectAll("text").remove();
      }
    });

    legend
      .selectAll("li")
      .data(categories, (d) => d.cat)
      .join("li")
      .style("--c", (d) => d.color)
      .html((d) => `<i></i>${categoryLabel(d.cat)} <b>${d.n}</b>`);
  }

  render();
  let lastWidth = container.clientWidth;
  new ResizeObserver(() => {
    if (container.clientWidth === lastWidth) return;
    lastWidth = container.clientWidth;
    render();
  }).observe(container);

  // the categories switch on one by one once the treemap is in view
  const lightUp = new IntersectionObserver(
    (entries) => {
      if (!entries[0].isIntersecting) return;
      container.classList.add("is-lit");
      lightUp.disconnect();
    },
    { threshold: 0.3 }
  );
  lightUp.observe(container);
}

/// Dock: scalable slider ///

lightsReady.then(() => {
  const sliderSvg = document.querySelector("#slider .slider-svg");
  if (sliderSvg) {
    sliderSvg.setAttribute("viewBox", "0 0 910 60");
    sliderSvg.removeAttribute("width");
    sliderSvg.removeAttribute("height");
  }
});

/// Round timeline's own year control ///

const timelineYear = document.getElementById("timeline-year");
const timelineYearOut = document.getElementById("timeline-year-out");
timelineYear.addEventListener("input", () => {
  timelineYearOut.textContent = timelineYear.value;
  setYear(+timelineYear.value);
});
// arriving at the section shows whatever the slider says
new IntersectionObserver(
  (entries) => {
    if (entries[0].isIntersecting) setYear(+timelineYear.value);
  },
  { threshold: 0.4 }
).observe(document.getElementById("cronologia"));

/// Gallery + lightbox ///

function fillGallery(container, indices) {
  indices.forEach((i) => {
    const photo = GALLERY[i];
    const fig = document.createElement("figure");
    fig.className = "gallery__item reveal";
    fig.tabIndex = 0;
    // in the page first, the address last: an image given its src before
    // it is in the document loads at once, lazy or not (all 18 archive
    // photos were downloaded when the page opened)
    container.appendChild(fig);
    const img = document.createElement("img");
    img.alt = `Piazza del Duomo, ${photo.year}`;
    img.loading = "lazy";
    img.decoding = "async";
    img.width = photo.w;
    img.height = photo.h;
    fig.appendChild(img);
    const caption = document.createElement("figcaption");
    caption.textContent = photo.year;
    fig.appendChild(caption);
    // the grid shows a thumbnail (scripts/make-thumbs.py); the lightbox
    // opens the original
    img.src = `img/gallery/thumbs/${photo.src}`;
    fig.addEventListener("click", () => openLightbox(i));
    fig.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openLightbox(i);
      }
    });
  });
}

fillGallery(document.getElementById("gallery"), GALLERY.map((_, i) => i));
fillGallery(document.getElementById("gallery-strip"), GALLERY_STRIP);

const lightbox = document.getElementById("lightbox");
const lightboxImg = lightbox.querySelector("img");
const lightboxCaption = lightbox.querySelector("figcaption");
let lightboxIndex = 0;

function showPhoto(i) {
  lightboxIndex = (i + GALLERY.length) % GALLERY.length;
  const photo = GALLERY[lightboxIndex];
  lightboxImg.src = `img/gallery/${photo.src}`;
  lightboxImg.alt = `Piazza del Duomo, ${photo.year}`;
  lightboxCaption.textContent = photo.caption ? `${photo.year} — ${photo.caption}` : photo.year;
}

function openLightbox(i) {
  showPhoto(i);
  lightbox.showModal();
}

lightbox.querySelector(".lightbox__close").addEventListener("click", () => lightbox.close());
lightbox.querySelector(".lightbox__nav--prev").addEventListener("click", () => showPhoto(lightboxIndex - 1));
lightbox.querySelector(".lightbox__nav--next").addEventListener("click", () => showPhoto(lightboxIndex + 1));
lightbox.addEventListener("click", (e) => {
  if (e.target === lightbox) lightbox.close();
});
lightbox.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") showPhoto(lightboxIndex - 1);
  if (e.key === "ArrowRight") showPhoto(lightboxIndex + 1);
});

/// Top bar ///

const hero = document.querySelector(".hero");
new IntersectionObserver((entries) => {
  document.body.classList.toggle("is-past-hero", !entries[0].isIntersecting);
}).observe(hero);

const navLinks = document.querySelectorAll(".topbar__nav a");
const navObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      navLinks.forEach((a) => a.classList.toggle("is-active", a.hash === "#" + entry.target.id));
    });
  },
  { rootMargin: "-45% 0px -45% 0px" }
);
navLinks.forEach((a) => {
  const target = document.querySelector(a.hash);
  if (target) navObserver.observe(target);
});

/// Sections menu (phones) ///

// On phones the section links leave the bar for a menu behind the burger,
// next to "Partecipa": the same links, copied once.
const burger = document.querySelector(".topbar__burger");
const sectionsMenu = document.getElementById("sections-menu");
const sectionLinks = document.querySelectorAll(".topbar__nav > a");
sectionLinks.forEach((a) => {
  const item = document.createElement("li");
  item.append(a.cloneNode(true));
  sectionsMenu.append(item);
});

function setSectionsMenu(open) {
  sectionsMenu.hidden = !open;
  burger.setAttribute("aria-expanded", open);
  if (open) {
    // lit like the bar's own links (js marks those as the page scrolls)
    const copies = sectionsMenu.querySelectorAll("a");
    sectionLinks.forEach((a, i) => copies[i].classList.toggle("is-active", a.classList.contains("is-active")));
  }
}
burger.addEventListener("click", () => setSectionsMenu(sectionsMenu.hidden));
sectionsMenu.addEventListener("click", (event) => {
  if (event.target.closest("a")) setSectionsMenu(false);
});
document.addEventListener("click", (event) => {
  if (!sectionsMenu.hidden && !event.target.closest(".topbar__sections")) setSectionsMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !sectionsMenu.hidden) {
    setSectionsMenu(false);
    burger.focus();
  }
});

/// The year slider on phones ///

// A native range in the dock, for fingers: it drives the facade through
// the same setYear as the rest of the page, and follows the year shown.
const dockRange = document.getElementById("dock-range");
const dockValue = document.getElementById("value");
if (dockRange && dockValue) {
  dockRange.addEventListener("input", () => setYear(+dockRange.value));
  new MutationObserver(() => {
    const year = parseInt(dockValue.textContent, 10);
    if (year && document.activeElement !== dockRange) dockRange.value = year;
  }).observe(dockValue, { childList: true, characterData: true, subtree: true });
}
