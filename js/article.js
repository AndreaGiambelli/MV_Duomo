"use strict";

// articolo.html: the article's own scrollytelling around the viz. The facade,
// logo wall and round timeline are drawn by js/duomoLights.js; this file only
// decides which year they show (through window.duomoLights.setYear) as the
// reader scrolls, and runs the parts that are the article's alone (gallery,
// lightbox, top bar).

// Archive photos in img/gallery, named <year>-<n>.jpg. Captions to be written.
const GALLERY = [
  { src: "1946-01.jpg", year: 1946, caption: "" },
  { src: "1948-02.jpg", year: 1948, caption: "" },
  { src: "1949-03.jpg", year: 1949, caption: "" },
  { src: "1950-04.jpg", year: 1950, caption: "" },
  { src: "1951-05.jpg", year: 1951, caption: "Sul set di Miracolo a Milano" },
  { src: "1951-06.jpg", year: 1951, caption: "" },
  { src: "1954-07.jpg", year: 1954, caption: "" },
  { src: "1956-08.jpg", year: 1956, caption: "" },
  { src: "1960-09.jpg", year: 1960, caption: "" },
  { src: "1961-10.jpg", year: 1961, caption: "" },
  { src: "1969-11.jpg", year: 1969, caption: "" },
  { src: "1975-12.jpg", year: 1975, caption: "" },
  { src: "1979-13.jpg", year: 1979, caption: "" },
  { src: "1980-14.jpg", year: 1980, caption: "" },
  { src: "1985-15.jpg", year: 1985, caption: "" },
  { src: "1990-16.jpg", year: 1990, caption: "" },
  { src: "1994-17.jpg", year: 1994, caption: "" },
  { src: "1996-18.jpg", year: 1996, caption: "" },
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

// "N insegne accese" on each step card, counted from the same CSV.
d3.csv("logos.csv").then((rows) => {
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
// The treemap paints each cell in its sign's color on the facade, and each
// category in the color of its longest-lived sign. Until the facade SVG has
// loaded, and for the few signs with no artwork, the round timeline's muted
// base color.
const SIGN_FALLBACK_COLOR = "#b0909d";
const UNCLASSIFIED_COLOR = "#8a8a96";
const signColorsReady = new Promise((resolve) =>
  document.addEventListener("duomolights:colors", resolve, { once: true })
);

// A sign's color: its facade glow color where it has one (duomoLights.js
// leaves neutral colors out of that, so white signs have none), else the
// most used bright stroke/fill in its artwork, white included. unlit: a
// painted sign, which doesn't glow on the facade either.
function signLook(name) {
  const key = name.trim().toLowerCase();
  const sign = Array.from(document.querySelectorAll("#Logos [data-logo]")).find(
    (el) => el.dataset.logo.trim().toLowerCase() === key
  );
  if (!sign) return null;
  const unlit = sign.classList.contains("unlit") || !!sign.querySelector(".unlit");
  const glow = window.duomoLights && window.duomoLights.accentColor(name);
  if (glow) return { color: glow, unlit };
  const counts = new Map();
  sign.querySelectorAll("*").forEach((el) => {
    ["stroke", "fill"].forEach((attr) => {
      const value = el.getAttribute(attr);
      if (!value || value === "none" || value.startsWith("url")) return;
      const { r, g, b } = d3.rgb(value);
      // dark backing panels aren't light
      if (Math.max(r, g, b) < 70) return;
      counts.set(value, (counts.get(value) || 0) + 1);
    });
  });
  const top = d3.greatest(counts, ([, n]) => n);
  return top ? { color: top[0], unlit } : null;
}

// a sign's name as the reader sees it: logos.csv's label column
function signLabel(logo) {
  return logo.label || logo.logoName;
}

// "1951–1979", or just "1951" for a sign that lasted a single year
function signYears(logo) {
  return +logo.logoStart === +logo.logoEnd ? `${logo.logoStart}` : `${logo.logoStart}–${logo.logoEnd}`;
}

function drawTreemap(logos) {
  const container = document.getElementById("treemap");
  const tooltip = document.getElementById("treemap-tooltip");
  if (!container) return;

  const byCategory = d3.group(logos, (d) => d.categoria || "");
  const root = d3
    .hierarchy({
      children: Array.from(byCategory, ([cat, items]) => ({ cat, children: items.map((logo) => ({ logo })) })),
    })
    .count()
    // categories by size (unclassified last), signs inside by first year
    .sort((a, b) =>
      a.data.logo
        ? a.data.logo.logoStart - b.data.logo.logoStart
        : (a.data.cat === "") - (b.data.cat === "") || b.value - a.value
    );
  function colorSigns() {
    root.leaves().forEach((leaf) => {
      const look = signLook(leaf.data.logo.logoName);
      leaf.color = look ? look.color : SIGN_FALLBACK_COLOR;
      leaf.unlit = look ? look.unlit : false;
      // its own offset in the facade signs' 9s flicker, so they don't
      // all dip together
      leaf.flickerDelay = -Math.random() * 9;
    });
    root.children.forEach((cat) => {
      const coloured = cat.leaves().filter((leaf) => leaf.color !== SIGN_FALLBACK_COLOR);
      const longest = d3.greatest(coloured, (leaf) => leaf.data.logo.logoEnd - leaf.data.logo.logoStart);
      cat.color = cat.data.cat === "" ? UNCLASSIFIED_COLOR : longest ? longest.color : SIGN_FALLBACK_COLOR;
    });
  }
  colorSigns();

  // only categories big enough get their name drawn inside; the rest are
  // listed in a legend under the treemap (thresholds set per width in render)
  let minLabelW = 130;
  let minLabelH = 110;
  const hasLabel = (d) => d.x1 - d.x0 > minLabelW && d.y1 - d.y0 > minLabelH;
  const legend = d3.select(container).append("ul").attr("class", "tm-legend");

  function render() {
    const style = getComputedStyle(container);
    const width = container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const small = width < 600;
    const height = Math.round(small ? width * 1.7 : width * 0.56);
    minLabelW = small ? 96 : 130;
    minLabelH = small ? 86 : 110;
    const labelTop = small ? 50 : 60;

    d3
      .treemap()
      .size([width, height])
      .tile(d3.treemapSquarify.ratio(1.2))
      .paddingInner((d) => (d.depth === 0 ? 12 : 2))
      .paddingOuter((d) => (d.depth === 0 ? 0 : 7))
      .paddingTop((d) => (d.depth === 1 && hasLabel(d) ? labelTop : d.depth === 0 ? 0 : 7))
      .round(true)(root);

    const svg = d3
      .select(container)
      .selectAll("svg")
      .data([null])
      .join((enter) => enter.insert("svg", ".tm-legend"))
      .attr("viewBox", `0 0 ${width} ${height}`);

    const cats = svg
      .selectAll("g.tm-cat")
      .data(root.children, (d) => d.data.cat)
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
      .attr("rx", 10);

    cats
      .selectAll("rect.tm-leaf")
      .data((d) => d.leaves())
      .join("rect")
      .attr("class", (d) => (d.unlit ? "tm-leaf tm-leaf--unlit" : "tm-leaf"))
      .style("--lc", (d) => d.color)
      .style("--fd", (d) => d.flickerDelay + "s")
      .attr("x", (d) => d.x0)
      .attr("y", (d) => d.y0)
      .attr("width", (d) => Math.max(0, d.x1 - d.x0))
      .attr("height", (d) => Math.max(0, d.y1 - d.y0))
      .attr("rx", 3)
      .on("mousemove", (event, d) => {
        const logo = d.data.logo;
        tooltip.innerHTML =
          `<strong>${signLabel(logo)}</strong><br>` +
          `${categoryLabel(d.parent.data.cat)} · ${signYears(logo)}`;
        // kept clear of the screen edges (it's centred on the pointer)
        tooltip.style.left = Math.min(innerWidth - 170, Math.max(170, event.clientX)) + "px";
        tooltip.style.top = event.clientY + "px";
        tooltip.style.opacity = "1";
      })
      .on("mouseleave", () => (tooltip.style.opacity = "0"));

    const labelled = cats.filter(hasLabel);
    labelled
      .append("text")
      .attr("class", "tm-name")
      .attr("x", (d) => d.x0 + 14)
      .attr("y", (d) => d.y0 + (small ? 27 : 32))
      .text((d) => categoryLabel(d.data.cat));
    labelled
      .append("text")
      .attr("class", "tm-count")
      .attr("x", (d) => d.x0 + 15)
      .attr("y", (d) => d.y0 + (small ? 42 : 50))
      .text((d) => `${d.value} INSEGNE`);

    legend
      .selectAll("li")
      .data(root.children.filter((d) => !hasLabel(d)), (d) => d.data.cat)
      .join("li")
      .style("--c", (d) => d.color)
      .html((d) => `<i></i>${categoryLabel(d.data.cat)} <b>${d.value}</b>`);
  }

  render();
  signColorsReady.then(() => {
    colorSigns();
    render();
  });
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
    fig.innerHTML = `<img src="img/gallery/${photo.src}" alt="Piazza del Duomo, ${photo.year}" loading="lazy" decoding="async" /><figcaption>${photo.year}</figcaption>`;
    fig.addEventListener("click", () => openLightbox(i));
    fig.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openLightbox(i);
      }
    });
    container.appendChild(fig);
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
