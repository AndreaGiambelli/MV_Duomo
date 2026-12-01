// Before/after screenshots of the facade, same year, viewport and state,
// for scripts/optimize-facade.py:
//
//   node render/compare-facade.mjs <before-url> <after-url> <out-dir>
//
// For every case: the page opened in a fresh headless Chrome, the facade
// set to one year (or the switched-off facade of 1973/1999, or the
// catalogue), left to settle, then captured with CSS animations stopped
// (the neon flicker would otherwise differ between any two shots).
// Math.random is seeded the same way on both sides. Writes
// <case>-before.png / -after.png; compare them with
// scripts/diff-screenshots.py.
import { chromium } from "playwright";
import fs from "node:fs";

// a third url, optional: a second "before" run (same page as the first),
// to measure how much two identical pages differ anyway (the JS-driven
// neon sequences keep moving) -- saved as <case>-control.png
const [before, after, outDir, control] = process.argv.slice(2);
if (!outDir) {
  console.error("usage: node render/compare-facade.mjs <before-url> <after-url> <out-dir>");
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

// year cases: the facade shown sharp (the walk's last step), one year set
const YEARS = [1948, 1950, 1958, 1975, 1987, 1989, 1990, 1999];
const CASES = [
  ...YEARS.map((year) => ({ name: `anno-${year}`, device: DESKTOP, year })),
  { name: "anno-1989-telefono", device: PHONE, year: 1989 },
  { name: "spenta-1973", device: DESKTOP, zone: ".dark-facade__off", index: 0 },
  { name: "spenta-1999", device: DESKTOP, zone: ".dark-facade__off", index: 1 },
  { name: "catalogo", device: DESKTOP, catalogue: true },
  // text only, for the fonts: a chapter and the credits
  { name: "testo-storia", device: DESKTOP, selector: "#storia .chapter--first" },
  { name: "testo-crediti", device: DESKTOP, selector: "#crediti" },
  { name: "testo-storia-telefono", device: PHONE, selector: "#storia .chapter--first" },
];

async function shoot(browser, url, c, file) {
  const context = await browser.newContext(c.device);
  const page = await context.newPage();
  // the same pseudo-random sequence on both sides
  await page.addInitScript(() => {
    let seed = 42;
    Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  });
  await page.goto(url, { waitUntil: "load" });
  await page.waitForSelector("#map #viewport", { timeout: 120000 });
  await page.waitForLoadState("networkidle");
  if (c.year) {
    await page.evaluate(() => {
      const step = document.querySelector("[data-dock]");
      window.scrollTo({ top: step.getBoundingClientRect().top + scrollY - 40, behavior: "instant" });
    });
    await page.waitForTimeout(1500);
    await page.evaluate((y) => window.duomoLights.setYear(y), c.year);
  } else if (c.zone) {
    await page.evaluate(({ zone, index }) => {
      const el = document.querySelectorAll(zone)[index];
      const r = el.getBoundingClientRect();
      window.scrollTo({ top: r.top + scrollY + r.height / 2 - innerHeight / 2, behavior: "instant" });
    }, c);
  } else if (c.selector) {
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 80, behavior: "instant" });
    }, c.selector);
  } else if (c.catalogue) {
    await page.evaluate(() => {
      const el = document.getElementById("logo-wall");
      window.scrollTo({ top: el.getBoundingClientRect().top + scrollY + 200, behavior: "instant" });
    });
  }
  // switch-on sequences and fades: long enough to reach their steady state
  await page.waitForTimeout(7000);
  await page.waitForLoadState("networkidle");
  // the crowd video behind the facade is a layer of its own, not part of
  // the SVG under test, and its frame can't be pinned reliably: hidden on
  // both sides (the still piazza plate under it stays)
  await page.addStyleTag({ content: "#piazza-bg { visibility: hidden !important; }" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: file, animations: "disabled" });
  await context.close();
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
for (const c of CASES) {
  await shoot(browser, before, c, `${outDir}/${c.name}-before.png`);
  await shoot(browser, after, c, `${outDir}/${c.name}-after.png`);
  if (control) await shoot(browser, control, c, `${outDir}/${c.name}-control.png`);
  console.log("done", c.name);
}
await browser.close();
