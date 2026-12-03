// Screenshots and frame times of articolo.html's lit parts, to compare two
// builds (before / after a rendering change), headless (Chrome):
//
//   python3 scripts/build.py && python3 scripts/preview.py dist 8796
//   node render/compare-article.mjs http://localhost:8796/le-luci-in-duomo/ before <out-dir>
//   ...the same for the other build, as "after"...
//   python3 scripts/diff-screenshots.py <out-dir>
//
// Screenshots are taken with reduced motion (no flicker, no light
// sequences, no autoplay) and the street video paused, so two runs of the
// same build match; the animations are checked by the frame-time part,
// which runs with motion on: a scroll through the whole page, then a burst
// of year changes, recording every frame's duration, the frames over 50
// ms, and how many SVG filters and elements the page holds before and
// after (they must not grow with use). Headless numbers are only good for
// comparing two builds on the same machine, never as a phone's.
import { chromium } from "playwright";
import fs from "fs";
import path from "path";

const [base, label, out] = process.argv.slice(2);
if (!base || !label || !out) {
  console.error("usage: node render/compare-article.mjs <article-url> <label> <out-dir>");
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });

const CASES = [
  // [name, selector to centre, extra wait ms]
  ["walk-1975", '.step[data-year="1975"]', 2500],
  ["walk-1987", '.step[data-year="1987"]', 2500],
  ["dark-1973-lit", '.dark-facade__lit[data-year="1973"]', 2500],
  ["dark-1973-off", '.dark-facade__off[data-year="1973"]', 2500],
  ["dark-1999-off", '.dark-facade__off[data-year="1999"]', 2500],
  ["treemap", "#treemap", 2500],
  ["timeline", "#timeline", 2000],
  ["figure", ".logo-figure", 2000],
  ["catalog", "#logo-wall-grid", 3500],
];

const browser = await chromium.launch({ channel: "chrome" });
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
};

for (const [device, opts] of Object.entries(DEVICES)) {
  const ctx = await browser.newContext({ ...opts, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelectorAll("#Logos [data-logo]").length > 0, null, { timeout: 60000 });
  await page.waitForTimeout(2000);
  for (const [name, selector, wait] of CASES) {
    const found = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.scrollIntoView({ block: "center" });
      return true;
    }, selector);
    if (!found) continue;
    // a walk step: its card down to the lower part of the window, the
    // facade above it in view (centred, on a phone, the card covers it)
    if (name.startsWith("walk")) {
      await page.waitForTimeout(400);
      await page.evaluate((sel) => {
        const card = document.querySelector(sel + " .card").getBoundingClientRect();
        scrollBy(0, card.top - innerHeight * 0.72);
      }, selector);
    }
    await page.waitForTimeout(wait);
    await page.evaluate(() => document.querySelectorAll("video").forEach((v) => { v.pause(); v.currentTime = 0; }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `${device}-${name}-${label}.png`) });
  }
  if (errors.length) console.log(`${device} errors:\n  ` + errors.join("\n  "));
  await ctx.close();
}

// frame times, motion on (desktop size; the phone's own numbers come from the phone)
{
  const ctx = await browser.newContext(DEVICES.desktop);
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelectorAll("#Logos [data-logo]").length > 0, null, { timeout: 60000 });
  await page.waitForTimeout(3000);
  const count = () =>
    page.evaluate(() => ({ filters: document.querySelectorAll("filter").length, elements: document.getElementsByTagName("*").length }));
  const before = await count();
  const record = (fn) =>
    page.evaluate(async (fnSrc) => {
      const frames = [];
      let last = performance.now();
      let on = true;
      const tick = (t) => {
        frames.push(t - last);
        last = t;
        if (on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      await new Function(`return (${fnSrc})()`)();
      on = false;
      frames.shift();
      const sorted = frames.slice().sort((a, b) => a - b);
      const avg = frames.reduce((s, f) => s + f, 0) / frames.length;
      return {
        frames: frames.length,
        fps: +(1000 / avg).toFixed(1),
        p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
        max: +sorted[sorted.length - 1].toFixed(1),
        over50: frames.filter((f) => f > 50).length,
      };
    }, fn.toString());
  const scroll = await record(async () => {
    const H = document.documentElement.scrollHeight - innerHeight;
    for (let y = 0; y <= H; y += 40) {
      scrollTo(0, y);
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
  // back to the walk, then the years as fast as a finger on the slider
  await page.evaluate(() => document.querySelector("[data-dock]").scrollIntoView({ block: "center" }));
  await page.waitForTimeout(1500);
  const years = await record(async () => {
    for (let round = 0; round < 3; round++)
      for (let y = 1945; y <= 1999; y++) {
        window.duomoLights.setYear(y);
        await new Promise((r) => setTimeout(r, 30));
      }
  });
  // in and out of the 1973 switch-off, interrupted half-way each time
  const darkness = await record(async () => {
    const lit = document.querySelector('.dark-facade__lit[data-year="1973"]');
    const off = document.querySelector('.dark-facade__off[data-year="1973"]');
    for (let i = 0; i < 6; i++) {
      off.scrollIntoView({ block: "center" });
      await new Promise((r) => setTimeout(r, i % 2 ? 1200 : 450));
      lit.scrollIntoView({ block: "center" });
      await new Promise((r) => setTimeout(r, i % 2 ? 1200 : 450));
    }
  });
  const after = await count();
  const result = { scroll, years, darkness, before, after };
  fs.writeFileSync(path.join(out, `perf-${label}.json`), JSON.stringify(result, null, 2));
  console.log(label, JSON.stringify(result));
  await ctx.close();
}
await browser.close();
