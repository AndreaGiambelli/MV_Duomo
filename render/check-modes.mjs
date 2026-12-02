// No URL parameter may turn on a development mode or a simulation once
// the site is published; locally, the same parameters must still work.
//
//   python3 scripts/build.py && python3 scripts/preview.py dist 8790
//   node render/check-modes.mjs [port]
//
// Opens dist/ under published-looking host names (Chrome maps them to this
// machine) and under localhost, with every development switch the code
// knows (?demo, ?scenario, ?analytics=dev, ?analytics-debug, ?render,
// ?poll=live, ?bot), and
// checks what turned on. Exits with 1 if anything is wrong.
// (*.pages.dev can't be used over plain http: Chrome forces https on .dev;
// for js/environment.js any non-local host name is the same case.)
import { chromium } from "playwright";

const port = process.argv[2] || "8790";
const PUBLIC_HOSTS = ["milanovisibile.com", "anteprima.mv-duomo.example"];
const PARAMS = [
  "",
  "?demo",
  "?demo&scenario=molti",
  "?analytics=dev",
  "?analytics-debug",
  "?analytics=dev&analytics-debug&demo&scenario=gia-votato",
  "?render",
  "?render&from=10&vertical",
  "?poll=live",
  "?poll=live&bot=dev",
];

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL ?? "chrome",
  args: [`--host-resolver-rules=${PUBLIC_HOSTS.map((h) => `MAP ${h} 127.0.0.1`).join(", ")}`],
});

async function state(url) {
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(1500);
  const s = await page.evaluate(() => ({
    local: window.LuciEnv ? window.LuciEnv.local : null,
    analytics: window.LuciAnalytics.mode,
    analyticsEnabled: window.LuciAnalytics.enabled,
    panel: !!document.querySelector(".an-panel"),
    pollOpen: !document.querySelector("#poll-form fieldset").disabled,
    contribOpen: !document.querySelector(".contrib__choice").disabled,
    // shown, not merely un-hidden: CSS could display a hidden element
    demoBadges: [...document.querySelectorAll("[data-demo-only]")].filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden").length,
    render: document.body.classList.contains("render-mode"),
  }));
  await page.close();
  return s;
}

const failures = [];
const check = (label, ok, s) => {
  if (!ok) failures.push(`${label}: ${JSON.stringify(s)}`);
};

for (const host of PUBLIC_HOSTS) {
  for (const q of PARAMS) {
    const label = `${host}${q}`;
    const s = await state(`http://${host}:${port}/le-luci-in-duomo/${q}`);
    check(
      label,
      !s.local && s.analytics === "off" && !s.analyticsEnabled && !s.panel && !s.pollOpen && !s.contribOpen && s.demoBadges === 0 && !s.render,
      s
    );
    console.log("pubblico", label.padEnd(80), s.analytics, s.pollOpen ? "sondaggio APERTO" : "sondaggio chiuso", s.render ? "RENDER" : "");
  }
}

// locally the switches still work
const local = async (q) => state(`http://localhost:${port}/le-luci-in-duomo/${q}`);
let s = await local("");
check("localhost", s.local && s.analytics === "dev" && s.pollOpen && s.demoBadges > 0, s);
s = await local("?analytics=off");
check("localhost?analytics=off", s.analytics === "off", s);
s = await local("?analytics-debug");
check("localhost?analytics-debug", s.panel, s);
s = await local("?render");
check("localhost?render", s.render, s);
console.log("locale: modalità di sviluppo disponibili", failures.length ? "" : "(ok)");

await browser.close();
if (failures.length) {
  console.error("PROBLEMI:\n  " + failures.join("\n  "));
  process.exit(1);
}
console.log(`ok: ${PUBLIC_HOSTS.length * PARAMS.length} combinazioni pubbliche, nessuna modalità attivata`);
