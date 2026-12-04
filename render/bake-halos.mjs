// LAB: bakes the facade's glow into images, once, so phones don't compute
// it on every frame (lab/glow-test.js shows them on lab-articolo.html).
//
//   python3 serve.py 8744          (from the repository)
//   node render/bake-halos.mjs http://localhost:8744
//
// Each glow unit of the facade (#Logos .glow-unit, as js/duomoLights.js
// builds them) gets a halo: the article's own SVG glow (GLOW_LAYERS in
// js/duomoLights.js: the facade's 4 layers, "full", and the catalog's 2,
// "light"), at the article's radius (a CSS blur radius R is stdDeviation
// R; the first bake, in git history, used R/2: half as wide a halo),
// minus the unit itself (the vector sign stays on top, sharp). A unit whose
// tubes are switched by a light sequence gets one halo per step, so each
// step's glow comes on and goes off with its own tubes. Steps are found by
// watching the page: tubes that switch at the same instants are one step.
// Output: lab/halos/{full,light}/<n>.webp and lab/halos/halos.json.
import { chromium } from "playwright";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const BASE = process.argv[2] || "http://localhost:8744";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "lab/halos");
const RES = 2; // px per facade unit
const QUALITY = 0.85; // WebP
const WATCH_MS = 28000; // two of the longest cycle (13 s), and a margin
// the article's layers; room: how far the glow reaches (3 standard
// deviations of the chained blurs, and a unit to spare)
const reach = (layers) => Math.ceil(3 * Math.sqrt(layers.reduce((s, [r]) => s + r ** 2, 0)) + 1);
const FULL = [[0.2, 1], [1.5, 0.75], [3.5, 0.5], [7, 0.28]];
const LIGHT = [[1, 1], [3, 1]];
const MODES = {
  full: { layers: FULL, room: reach(FULL) },
  light: { layers: LIGHT, room: reach(LIGHT) },
};

fs.rmSync(OUT, { recursive: true, force: true });
for (const m of Object.keys(MODES)) fs.mkdirSync(path.join(OUT, m), { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 2600, height: 1600 }, deviceScaleFactor: 1 });
// the plain facade page of the lab: no autoplay, the year stays put
await page.goto(`${BASE}/lab-facciata.html`, { waitUntil: "load" });
await page.waitForFunction(() => document.querySelectorAll("#Logos .glow-unit").length > 0, null, { timeout: 60000 });
await page.waitForTimeout(1500); // the light sequences come a frame later

// 1. watch which tubes switch, and when
console.log(`watching the light sequences for ${WATCH_MS / 1000} s...`);
const halos = await page.evaluate(async (watchMs) => {
  const SHAPES = "path, line, polyline, polygon, rect, circle, ellipse";
  const units = Array.from(document.querySelectorAll("#Logos .glow-unit"));
  const unitOf = new Map();
  units.forEach((u) => u.querySelectorAll(SHAPES).forEach((s) => { if (s.closest(".glow-unit") === u) unitOf.set(s, u); }));
  const times = new Map();
  const t0 = performance.now();
  const obs = new MutationObserver((records) => {
    const t = Math.round((performance.now() - t0) / 20); // 20 ms buckets
    records.forEach((r) => {
      if (!unitOf.has(r.target)) return;
      const list = times.get(r.target) || [];
      if (list[list.length - 1] !== t) list.push(t);
      times.set(r.target, list);
    });
  });
  obs.observe(document.getElementById("Logos"), { subtree: true, attributes: true, attributeFilter: ["style"] });
  await new Promise((res) => setTimeout(res, watchMs));
  obs.disconnect();

  const out = [];
  units.forEach((u, ui) => {
    const all = Array.from(u.querySelectorAll("*"));
    const own = Array.from(u.querySelectorAll(SHAPES)).filter((s) => s.closest(".glow-unit") === u);
    const switching = own.filter((s) => times.has(s));
    const key = u.closest("[data-logo]") ? u.closest("[data-logo]").dataset.logo : "";
    if (!switching.length) {
      out.push({ unit: ui, sign: key, tubes: null });
      return;
    }
    const steps = new Map();
    switching.forEach((s) => {
      const sig = times.get(s).join(",");
      if (!steps.has(sig)) steps.set(sig, []);
      steps.get(sig).push(all.indexOf(s));
    });
    const still = own.filter((s) => !times.has(s)).map((s) => all.indexOf(s));
    if (still.length) out.push({ unit: ui, sign: key, tubes: still, still: true });
    steps.forEach((tubes) => out.push({ unit: ui, sign: key, tubes }));
  });
  return out;
}, WATCH_MS);
const sequenced = new Set(halos.filter((h) => h.tubes && !h.still).map((h) => h.sign));
console.log(`${halos.length} halos (${sequenced.size} signs with sequences)`);

// 2. the page as a transparent sheet with one overlay to draw into
await page.addStyleTag({
  content: `html,body{background:transparent!important}
  body > *:not(#bake){visibility:hidden!important}
  #bake{position:fixed;left:0;top:0;z-index:2147483647;visibility:visible}`,
});

const manifest = [];
for (let i = 0; i < halos.length; i++) {
  const h = halos[i];
  const entry = { ...h };
  for (const [mode, spec] of Object.entries(MODES)) {
    // the halo (filtered tubes) and the mask (the whole unit, lit)
    const shots = {};
    let geo;
    for (const pass of ["halo", "mask"]) {
      geo = await page.evaluate(
        ({ h, spec, pass, RES }) => {
          const NS = "http://www.w3.org/2000/svg";
          document.getElementById("bake")?.remove();
          const root = document.querySelector("#map svg");
          const unit = document.querySelectorAll("#Logos .glow-unit")[h.unit];
          const b = unit.getBBox();
          const r = spec.room;
          // local -> facade units (the root's own user space)
          const M = root.getScreenCTM().inverse().multiply(unit.getScreenCTM());
          const pts = [[b.x - r, b.y - r], [b.x + b.width + r, b.y - r], [b.x - r, b.y + b.height + r], [b.x + b.width + r, b.y + b.height + r]]
            .map(([x, y]) => [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f]);
          const X = Math.floor(Math.min(...pts.map((p) => p[0])));
          const Y = Math.floor(Math.min(...pts.map((p) => p[1])));
          const W = Math.ceil(Math.max(...pts.map((p) => p[0]))) - X;
          const H = Math.ceil(Math.max(...pts.map((p) => p[1]))) - Y;
          const svg = document.createElementNS(NS, "svg");
          svg.id = "bake";
          svg.setAttribute("width", W * RES);
          svg.setAttribute("height", H * RES);
          svg.setAttribute("viewBox", `${X} ${Y} ${W} ${H}`);
          ["fill", "stroke", "color"].forEach((a) => root.getAttribute(a) !== null && svg.setAttribute(a, root.getAttribute(a)));
          const outer = document.createElementNS(NS, "g");
          outer.setAttribute("transform", `matrix(${M.a} ${M.b} ${M.c} ${M.d} ${M.e} ${M.f})`);
          const clone = unit.cloneNode(true);
          // nothing of the live page: no flicker, no CSS glow, all lit
          [clone, ...clone.querySelectorAll("*")].forEach((el) => {
            el.classList?.remove("glow-unit", "flicker-unit");
            el.style?.removeProperty("filter");
            el.style?.removeProperty("animation");
          });
          clone.style.opacity = "1";
          const cAll = Array.from(clone.querySelectorAll("*"));
          // units nested in this one bake their own halo
          Array.from(unit.querySelectorAll(".glow-unit")).forEach((n) => {
            const idx = Array.from(unit.querySelectorAll("*")).indexOf(n);
            if (cAll[idx]) cAll[idx].setAttribute("display", "none");
          });
          const tubes = h.tubes ? new Set(h.tubes) : null;
          cAll.forEach((el, k) => {
            if (!(el instanceof SVGGeometryElement)) return;
            el.style.opacity = pass === "halo" && tubes && !tubes.has(k) ? "0" : "1";
          });
          const inner = document.createElementNS(NS, "g");
          inner.appendChild(clone);
          if (pass === "halo") {
            const f = document.createElementNS(NS, "filter");
            f.id = "bake-f";
            f.setAttribute("color-interpolation-filters", "sRGB");
            f.setAttribute("filterUnits", "userSpaceOnUse");
            f.setAttribute("x", b.x - r);
            f.setAttribute("y", b.y - r);
            f.setAttribute("width", b.width + 2 * r);
            f.setAttribute("height", b.height + 2 * r);
            const color = unit.style.getPropertyValue("--glow-color").trim() || "#fff";
            let input = "SourceGraphic";
            spec.layers.forEach(([radius, opacity], k) => {
              const s = document.createElementNS(NS, "feDropShadow");
              s.setAttribute("in", input);
              s.setAttribute("dx", "0");
              s.setAttribute("dy", "0");
              s.setAttribute("stdDeviation", radius);
              s.setAttribute("flood-color", color);
              s.setAttribute("flood-opacity", opacity);
              s.setAttribute("result", "g" + k);
              f.appendChild(s);
              input = "g" + k;
            });
            const defs = document.createElementNS(NS, "defs");
            defs.appendChild(f);
            svg.appendChild(defs);
            inner.setAttribute("filter", "url(#bake-f)");
          }
          outer.appendChild(inner);
          svg.appendChild(outer);
          document.body.appendChild(svg);
          return { X, Y, W, H };
        },
        { h, spec, pass, RES }
      );
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const buf = await page.screenshot({ clip: { x: 0, y: 0, width: geo.W * RES, height: geo.H * RES }, omitBackground: true });
      shots[pass] = buf.toString("base64");
    }
    // halo minus the unit itself, as WebP with alpha
    const webp = await page.evaluate(async ({ halo, mask }) => {
      const load = (b64) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = "data:image/png;base64," + b64; });
      const [a, m] = await Promise.all([load(halo), load(mask)]);
      const c = document.createElement("canvas");
      c.width = a.width;
      c.height = a.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(a, 0, 0);
      ctx.globalCompositeOperation = "destination-out";
      ctx.drawImage(m, 0, 0);
      return c.toDataURL("image/webp", 0.85).split(",")[1];
    }, shots);
    fs.writeFileSync(path.join(OUT, mode, `${i}.webp`), Buffer.from(webp, "base64"));
    entry[mode] = { x: geo.X, y: geo.Y, w: geo.W, h: geo.H };
  }
  manifest.push(entry);
  if (i % 25 === 0) console.log(`  ${i + 1}/${halos.length}`);
}
fs.writeFileSync(path.join(OUT, "halos.json"), JSON.stringify({ res: RES, quality: QUALITY, halos: manifest }));
const size = (m) => fs.readdirSync(path.join(OUT, m)).reduce((s, f) => s + fs.statSync(path.join(OUT, m, f)).size, 0);
console.log(`done: full ${(size("full") / 1e6).toFixed(2)} MB, light ${(size("light") / 1e6).toFixed(2)} MB`);
await browser.close();
