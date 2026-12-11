// The poll in a real browser (Chrome via Playwright, from render/), on the
// real article, against the real local backend (wrangler pages dev, local
// Hyperdrive binding, local Supabase). Desktop and phone.
//
//   npm run db:start && npm run test:browser
//
// A poll of its own (mv-test-browser), created and removed here. Every
// request the page makes is recorded: none may leave 127.0.0.1.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { chromium } from "../../render/node_modules/playwright/index.mjs";
import { ROOT, localStatus, sql, dockerAvailable } from "../local/helpers.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";
import { startWrangler, connectionEnv, cleanup } from "../local/wrangler-run.js";

const status = dockerAvailable() ? localStatus() : null;
const skip = status ? false : "local Supabase not running (npm run db:start)";
const POLL = "mv-test-browser";
const PASSWORDS = Object.fromEntries(Object.keys(MODULE_DATABASE).map((m) => [m, randomBytes(18).toString("base64url")]));
const VARS = { MV_ENV: "development", MV_FEATURES: "participation,contributions", PARTICIPATION_PEPPER: randomBytes(32).toString("hex"), PARTICIPATION_POLL_ID: POLL };
const SHOTS = process.env.POLL_SCREENSHOTS || null; // a folder, to keep screenshots
let w, browser, demoSite;
const requests = [];

before(async () => {
  if (!status) return;
  for (const [m, { role }] of Object.entries(MODULE_DATABASE)) sql(`alter role ${role} password '${PASSWORDS[m]}';`);
  sql(`delete from participation.polls where id = '${POLL}';
       insert into participation.polls (id, choices) values ('${POLL}', array['permanente','occasioni','no','indeciso']);`);
  sql(`set role mv_participation_owner;
       insert into participation.settings (singleton, environment, operations_enabled) values (true, 'development', true)
       on conflict (singleton) do update set environment = 'development', operations_enabled = true;`);
  // two builds: the demo (as committed) and the live one (MV_POLL_MODE=live)
  const plain = spawnSync("python3", ["scripts/build.py"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, MV_POLL_MODE: "" } });
  assert.equal(plain.status, 0, plain.stderr);
  demoSite = mkdtempSync(join(tmpdir(), "mv-demo-site-"));
  cpSync(join(ROOT, "dist"), demoSite, { recursive: true });
  const live = spawnSync("python3", ["scripts/build.py"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, MV_POLL_MODE: "live" } });
  assert.equal(live.status, 0, live.stderr);
  w = await startWrangler(VARS, connectionEnv(PASSWORDS), { withSite: true });
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
});
after(async () => {
  if (browser) await browser.close();
  if (w) await w.stop();
  if (status) sql(`delete from participation.polls where id = '${POLL}';`, { allowError: true });
  if (demoSite) rmSync(demoSite, { recursive: true, force: true });
  cleanup();
  // dist/ back as committed (default modes), whatever happened above: a live
  // dist/ left behind would fail render/check-modes.mjs
  if (status) {
    const restored = spawnSync("python3", ["scripts/build.py"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, MV_POLL_MODE: "", MV_ANALYTICS_MODE: "" } });
    assert.equal(restored.status, 0, restored.stderr);
  }
});

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const DESKTOP = { viewport: { width: 1280, height: 800 } };

async function open(base, query, device = DESKTOP) {
  const context = await browser.newContext(device);
  const page = await context.newPage();
  page.on("request", (r) => requests.push(r.url()));
  const api = [];
  page.on("request", (r) => r.url().includes("/api/participation/") && api.push(`${r.method()} ${new URL(r.url()).pathname}`));
  await page.goto(`${base}/le-luci-in-duomo/${query}`, { waitUntil: "load" });
  return { context, page, api };
}
// scroll to the poll; with expectApi, wait for its first answer
async function reachPoll(page, { expectApi = true } = {}) {
  const answered = expectApi ? page.waitForResponse((r) => r.url().includes("/api/participation/poll")) : null;
  await page.evaluate(() => document.getElementById("riaccendere").scrollIntoView({ block: "start" }));
  if (answered) await answered;
  await page.waitForTimeout(100);
}
const fieldsetDisabled = (page) => page.evaluate(() => document.querySelector("#poll-form fieldset").disabled);
const results = (page) => page.locator("#poll-results");
const shot = async (page, name) => SHOTS && page.locator("#riaccendere").screenshot({ path: join(SHOTS, `${name}.png`) });

test("B1. desktop: nothing before the poll; vote; confirmation; cookie; come back", { skip, timeout: 120000 }, async () => {
  const { context, page, api } = await open(w.base, "");
  await page.waitForTimeout(1500);
  assert.deepEqual(api, [], "no request to the poll before the reader gets near it");
  assert.deepEqual(await context.cookies(), [], "no cookie on opening the article");

  await reachPoll(page);
  assert.deepEqual(api, ["GET /api/participation/poll"]);
  assert.equal(await fieldsetDisabled(page), false);
  assert.deepEqual(await context.cookies(), [], "no cookie for looking at the poll");
  assert.equal(await page.locator("[data-demo-only]:visible").count(), 0, "no demo badge in live mode");

  await page.locator('label.poll__option:has(input[value="occasioni"])').click();
  await page.locator("#poll-form button[type=submit]").click();
  await results(page).waitFor({ state: "visible" });
  assert.equal(await page.locator("#poll-results-title").textContent(), "Grazie per aver risposto.");
  const text = await results(page).textContent();
  assert.match(text, /I risultati saranno visibili dopo aver raccolto almeno 20 risposte\./);
  assert.ok(!/La raccolta delle risposte è iniziata/.test(text), "only the one sentence");
  assert.match(text, /La tua risposta: Sì, in occasioni speciali\./);
  assert.ok(!/%/.test(text), "no percentages below 20 votes");
  await shot(page, "1-desktop-below-threshold");

  const cookies = await context.cookies();
  assert.equal(cookies.length, 1);
  const [c] = cookies;
  assert.deepEqual([c.name, c.path, c.httpOnly, c.sameSite, c.secure, c.domain], ["mv_poll", "/api/participation", true, "Strict", false, "127.0.0.1"]);
  const days = (c.expires * 1000 - Date.now()) / 86400000;
  assert.ok(days > 89.9 && days <= 90, `expires in ${days} days`);
  assert.equal(await page.evaluate(() => document.cookie), "", "the page's scripts can't read it");
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0, "nothing in web storage");

  // On reload the browser restores the scroll position: the page starts
  // at the poll and asks for its state by itself, sometimes before reload()
  // returns. So listen before reloading, and don't scroll again (waiting
  // after the reload was the cause of the occasional 30 s timeout).
  const before = api.length;
  const answered = page.waitForResponse((r) => r.url().includes("/api/participation/poll"));
  await page.reload({ waitUntil: "load" });
  await answered;
  assert.ok(await page.evaluate(() => scrollY > 10000), "scroll position restored at the poll");
  await results(page).waitFor({ state: "visible" });
  assert.deepEqual(api.slice(before), ["GET /api/participation/poll"], "exactly one request on coming back");
  assert.equal(await page.locator("#poll-results-title").textContent(), "Hai già espresso la tua opinione.");
  await context.close();
  assert.equal(sql(`select count(*) from participation.votes where poll_id = '${POLL}';`).out, "1");
});

test("B2. phone: above the threshold, percentages and total; no horizontal scroll", { skip, timeout: 120000 }, async () => {
  sql(`insert into participation.votes (poll_id, dedupe_key, choice, synthetic)
       select '${POLL}', decode(md5(random()::text || i) || md5(random()::text || -i), 'hex'),
              (array['permanente','occasioni','no','indeciso'])[1 + (i % 4)], true
         from generate_series(1, 25) i;`);
  const { context, page } = await open(w.base, "", PHONE);
  await reachPoll(page);
  const expected = Number(sql(`select count(*) from participation.votes where poll_id = '${POLL}';`).out) + 1;
  await page.locator('label.poll__option:has(input[value="no"])').click();
  await page.locator("#poll-form button[type=submit]").click();
  await results(page).waitFor({ state: "visible" });
  assert.equal(await page.locator(".result__pct").count(), 4);
  const pcts = (await page.locator(".result__pct").allTextContents()).map((t) => Number(t.replace("%", "")));
  assert.equal(pcts.reduce((a, b) => a + b, 0), 100, `percentages ${pcts} must add up to 100`);
  assert.equal(await page.locator(".results__total").textContent(), `${expected} risposte raccolte.`);
  assert.equal(await page.locator(".result.is-mine .result__label").count(), 1);
  assert.match(await page.locator(".result.is-mine").textContent(), /No, preferisco/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `horizontal overflow ${overflow}px`);
  await page.waitForTimeout(600); // bars grow
  await shot(page, "2-phone-results");
  await context.close();
});

test("B3. closed poll: no form, the results; the vote button gone", { skip, timeout: 120000 }, async () => {
  sql(`update participation.polls set closed = true where id = '${POLL}';`);
  try {
    const { context, page } = await open(w.base, "");
    await reachPoll(page);
    await results(page).waitFor({ state: "visible" });
    assert.equal(await page.locator("#poll-results-title").textContent(), "Il sondaggio è chiuso.");
    assert.equal(await page.locator("#poll-form").isHidden(), true);
    await shot(page, "3-closed");
    await context.close();
  } finally {
    sql(`update participation.polls set closed = false where id = '${POLL}';`);
  }
});

test("B4. the build as committed is the demo locally, never touches the API, and no URL turns it live", { skip, timeout: 120000 }, async () => {
  const x = await startWrangler(VARS, connectionEnv(PASSWORDS), { siteDir: demoSite });
  try {
    for (const query of ["", "?poll=live", "?poll=live&bot=dev", "?mode=live"]) {
      const { context, page, api } = await open(x.base, query);
      await reachPoll(page, { expectApi: false });
      await page.waitForTimeout(800);
      assert.ok((await page.locator("[data-demo-only]:visible").count()) > 0, `demo badge ${query}`);
      assert.deepEqual(api, [], query);
      await context.close();
    }
  } finally {
    await x.stop();
  }
});

test("B5. feature off, service down, bot check failing: the right message, never a success", { skip, timeout: 240000 }, async () => {
  const cases = [
    [{ ...VARS, MV_FEATURES: "" }, connectionEnv(PASSWORDS), "", "Il sondaggio aprirà a breve.", null],
    [VARS, connectionEnv(PASSWORDS, { port: 59999 }), "", "Il servizio non è disponibile in questo momento. Riprova più tardi.", null],
    [{ ...VARS, PARTICIPATION_BOT_CHECK: "dev" }, connectionEnv(PASSWORDS), "?bot=fail", null, "Non è stato possibile verificare l’invio. Riprova."],
    [{ ...VARS, PARTICIPATION_BOT_CHECK: "dev" }, connectionEnv(PASSWORDS), "?bot=dev", null, "ok"],
    [{ ...VARS, PARTICIPATION_BOT_CHECK: "dev" }, connectionEnv(PASSWORDS), "?bot=flaky", null, "retry"],
  ];
  for (const [vars, env, extra, closedText, submitText] of cases) {
    const x = await startWrangler(vars, env, { withSite: true });
    try {
      const { context, page } = await open(x.base, extra);
      await reachPoll(page);
      if (closedText) {
        await page.waitForFunction((t) => document.getElementById("poll-hint").textContent === t, closedText);
        assert.equal(await fieldsetDisabled(page), true);
        assert.equal(await results(page).isHidden(), true);
      } else {
        await page.locator('label.poll__option:has(input[value="permanente"])').click();
        await page.locator("#poll-form button[type=submit]").click();
        if (submitText === "ok") {
          await results(page).waitFor({ state: "visible" });
        } else if (submitText === "retry") {
          // the check fails once: the form stays as it was, the answer
          // selected; the same button again asks for a new token and passes
          await page.locator("#poll-message").waitFor({ state: "visible" });
          assert.equal(await page.locator("#poll-message").textContent(), "Non è stato possibile verificare l’invio. Riprova.");
          assert.equal(await page.locator('input[value="permanente"]').isChecked(), true);
          assert.equal(await fieldsetDisabled(page), false);
          await page.locator("#poll-form button[type=submit]").click();
          await results(page).waitFor({ state: "visible" });
          assert.equal(await page.locator("#poll-results-title").textContent(), "Grazie per aver risposto.");
        } else {
          await page.locator("#poll-message").waitFor({ state: "visible" });
          assert.equal(await page.locator("#poll-message").textContent(), submitText);
          assert.equal(await results(page).isHidden(), true, "no confirmation without the server's");
          assert.deepEqual(await context.cookies(), []);
          await shot(page, "4-verification-failed");
        }
      }
      await context.close();
    } finally {
      await x.stop();
    }
  }
});

test("B7. write cap reached: a clear message, the answer still selected, a safe retry", { skip, timeout: 120000 }, async () => {
  const rows = () => Number(sql(`select count(*) from participation.votes where poll_id = '${POLL}';`).out);
  // this minute's quota already used up
  sql(`insert into participation.vote_rate (poll_id, minute, votes) values ('${POLL}', date_trunc('minute', now()), 60)
       on conflict (poll_id, minute) do update set votes = 60;
       insert into participation.vote_rate (poll_id, minute, votes) values ('${POLL}', date_trunc('minute', now()) + interval '1 minute', 60)
       on conflict (poll_id, minute) do update set votes = 60;`);
  const before = rows();
  const { context, page, api } = await open(w.base, "", PHONE);
  const submissions = [];
  page.on("request", (r) => r.method() === "POST" && r.url().endsWith("/api/participation/vote") && submissions.push(JSON.parse(r.postData()).submission));
  try {
    await reachPoll(page);
    await page.locator('label.poll__option:has(input[value="indeciso"])').click();
    await page.locator("#poll-form button[type=submit]").click();
    await page.locator("#poll-message").waitFor({ state: "visible" });
    assert.equal(await page.locator("#poll-message").textContent(), "Stiamo ricevendo molte risposte. Riprova tra un minuto.");
    assert.equal(await page.locator('input[value="indeciso"]').isChecked(), true, "the answer is not lost");
    assert.equal(await fieldsetDisabled(page), false);
    assert.equal(await page.locator("#poll-form button[type=submit]").isEnabled(), true);
    assert.equal(await results(page).isHidden(), true, "no confirmation");
    assert.deepEqual(await context.cookies(), [], "no cookie without an accepted vote");
    assert.equal(rows(), before);
    await shot(page, "5-busy");
    // the minute passes (here: the counters go); the same button again
    sql(`delete from participation.vote_rate where poll_id = '${POLL}';`);
    await page.locator("#poll-form button[type=submit]").click();
    await results(page).waitFor({ state: "visible" });
    assert.equal(await page.locator("#poll-results-title").textContent(), "Grazie per aver risposto.");
    assert.equal(rows(), before + 1);
    // the two attempts carried the same submission id: retrying is safe
    assert.equal(api.filter((a) => a.startsWith("POST")).length, 2);
    assert.equal(submissions.length, 2);
    assert.equal(submissions[0], submissions[1]);
  } finally {
    sql(`delete from participation.vote_rate where poll_id = '${POLL}';`);
    await context.close();
  }
});

test("B6. every request stayed on this machine", { skip }, () => {
  const outside = [...new Set(requests.map((u) => new URL(u)).filter((u) => !["127.0.0.1", "localhost"].includes(u.hostname) && !["data:", "blob:"].includes(u.protocol)).map((u) => u.origin))];
  assert.deepEqual(outside, []);
  assert.ok(requests.length > 50, "the article actually loaded");
});

// B2 (pre-launch): the poll changes state while the page is open. The vote
// is refused by the server, and the page says what happened: "not open yet"
// is not "closed" (staging test, group 2, 4 December 2026).
test("B8. page open, then the poll moves to not-yet-open or closed: the right message, no vote", { skip, timeout: 120000 }, async () => {
  const cases = [
    [`update participation.polls set opens_at = now() + interval '1 day' where id = '${POLL}';`, "Il sondaggio aprirà a breve.", "POLL_NOT_OPEN"],
    [`update participation.polls set closed = true where id = '${POLL}';`, "Il sondaggio è chiuso.", "POLL_CLOSED"],
  ];
  for (const [change, text, label] of cases) {
    const before = Number(sql(`select count(*) from participation.votes where poll_id = '${POLL}';`).out);
    const { context, page } = await open(w.base, "");
    await reachPoll(page);
    assert.equal(await fieldsetDisabled(page), false, `${label}: open when the page loaded`);
    sql(`set role mv_participation_owner; ${change} reset role;`);
    try {
      await page.locator('label.poll__option:has(input[value="no"])').click();
      const answered = page.waitForResponse((r) => r.url().includes("/api/participation/vote"));
      await page.locator("#poll-form button[type=submit]").click();
      const response = await answered;
      assert.equal(response.status(), 409, label);
      assert.equal((await response.json()).error.code, label.toLowerCase(), label);
      await page.waitForFunction((t) => document.getElementById("poll-hint").textContent === t, text);
      assert.equal(await fieldsetDisabled(page), true, `${label}: form closed`);
      assert.deepEqual(await context.cookies(), [], `${label}: no cookie`);
      assert.equal(Number(sql(`select count(*) from participation.votes where poll_id = '${POLL}';`).out), before, `${label}: nothing written`);
      await shot(page, `8-${label.toLowerCase()}`);
    } finally {
      sql(`set role mv_participation_owner; update participation.polls set opens_at = null, closed = false where id = '${POLL}'; reset role;`);
      await context.close();
    }
  }
});

// Contributions V1 in the real page: a photo uploaded with progress, then the
// form sent; a memory sent. Nothing stored in the browser, no cookie.
test("B9. contributions: a photo and a memory, from the real forms to the database", { skip, timeout: 120000 }, async () => {
  sql(`set role mv_contributions_owner;
       insert into contributions.settings (singleton, environment, operations_enabled) values (true, 'development', true)
       on conflict (singleton) do update set environment = 'development', operations_enabled = true;
       reset role;`);
  const count = () => sql("select count(*) from contributions.submissions;").out;
  const before = Number(count());
  const { context, page } = await open(w.base, "");
  try {
    await page.evaluate(() => document.getElementById("contribuisci").scrollIntoView({ block: "start" }));
    await page.locator('[aria-controls="contrib-materiale"]').click();
    const form = page.locator("#contrib-materiale");
    await form.locator("#contrib-files").setInputFiles({
      name: "insegna.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...randomBytes(3000)]),
    });
    await page.waitForFunction(() => /caricato/.test(document.querySelector("#contrib-file-list .file__status")?.textContent || ""));
    // a WebP is refused already in the page
    await form.locator("#contrib-files").setInputFiles({ name: "x.webp", mimeType: "image/webp", buffer: Buffer.from("RIFF0000WEBPVP8 ") });
    await page.waitForFunction(() => /non è una fotografia JPG, PNG o HEIC né un PDF/.test(document.querySelector("#contrib-materiale [data-form-message]")?.textContent || ""));
    // analytics (development mode, in memory): one attempt each, outcome only
    const fileEvents = await page.evaluate(() => window.LuciAnalytics.log.filter((e) => e.name === "contrib_file").map((e) => e.props));
    assert.deepEqual(fileEvents, [{ outcome: "ok" }, { outcome: "unsupported" }]);
    await form.locator('label.chip:has(input[name=rights][value="autore"])').click();
    await form.locator("#m-email").fill("prova@example.org");
    await form.locator("input[name=consent]").check();
    await form.locator("button[type=submit]").click();
    await page.locator("#contrib-thanks").waitFor({ state: "visible" });
    assert.equal(Number(count()), before + 1);
    assert.equal(sql("select count(*) from contributions.files f join contributions.submissions c on c.id = f.submission_id where c.email = 'prova@example.org';").out, "1");
    // a memory
    await page.locator('[aria-controls="contrib-ricordo"]').click();
    const memory = page.locator("#contrib-ricordo");
    await memory.locator("#r-text").fill("Ricordo le insegne accese.");
    await memory.locator("input[name=consent]").check();
    await memory.locator("button[type=submit]").click();
    await page.locator("#contrib-thanks").waitFor({ state: "visible" });
    assert.equal(Number(count()), before + 2);
    assert.deepEqual(await context.cookies(), [], "no cookie");
    assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage).length, Object.keys(sessionStorage).length]), [0, 0]);
    await shot(page, "9-contributions");
  } finally {
    await context.close();
    sql("set role mv_contributions_owner; delete from contributions.submissions; delete from contributions.files; delete from contributions.usage; reset role;", { allowError: true });
  }
});

// Found in staging (6 December 2026): a PDF or a HEIC (no preview) broke the
// file list (renderFile referenced an undefined variable): the file was never
// shown nor uploaded, and the form waited forever. JPEG-only tests missed it.
test("B10. contributions: a PDF and a HEIC without a declared type are listed, uploaded and sent", { skip, timeout: 120000 }, async () => {
  sql(`set role mv_contributions_owner;
       insert into contributions.settings (singleton, environment, operations_enabled) values (true, 'development', true)
       on conflict (singleton) do update set environment = 'development', operations_enabled = true;
       reset role;`);
  const { context, page } = await open(w.base, "");
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await page.evaluate(() => document.getElementById("contribuisci").scrollIntoView({ block: "start" }));
    await page.locator('[aria-controls="contrib-materiale"]').click();
    const form = page.locator("#contrib-materiale");
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic\0\0\0\0mif1heic"), randomBytes(200)]);
    await form.locator("#contrib-files").setInputFiles([
      { name: "documento.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n") },
      { name: "foto.heic", mimeType: "", buffer: heic },
    ]);
    await page.waitForFunction(() => [...document.querySelectorAll("#contrib-file-list .file__status")].filter((e) => /caricato/.test(e.textContent)).length === 2);
    assert.deepEqual(await page.locator("#contrib-file-list .file__thumb").allTextContents(), ["PDF", "HEIC"]);
    await form.locator('label.chip:has(input[name=rights][value="non-so"])').click();
    await form.locator("#m-email").fill("pdf@example.org");
    await form.locator("input[name=consent]").check();
    await form.locator("button[type=submit]").click();
    await page.locator("#contrib-thanks").waitFor({ state: "visible" });
    assert.equal(sql("select string_agg(f.content_type, ',' order by f.content_type) from contributions.files f join contributions.submissions c on c.id = f.submission_id where c.email = 'pdf@example.org';").out, "application/pdf,image/heic");
    // taxonomy 1.1: two attachments are "2" (bands 0-3), each upload one contrib_file "ok"
    const sent = await page.evaluate(() => window.LuciAnalytics.log.filter((e) => e.name === "contrib_submit" || e.name === "contrib_file").map((e) => [e.name, e.props.files ?? e.props.outcome]));
    assert.deepEqual(sent, [["contrib_file", "ok"], ["contrib_file", "ok"], ["contrib_submit", "2"]]);
    assert.deepEqual(errors, [], "no script error");
  } finally {
    await context.close();
    sql("set role mv_contributions_owner; delete from contributions.submissions; delete from contributions.files; delete from contributions.usage; reset role;", { allowError: true });
  }
});

// Found in staging (6 December 2026): a WebP named .jpg passed the page and was
// refused by the server (415) with the generic "rejected" text and a useless
// retry; the kill switch showed "not yet open" on a page that had been open.
test("B11. contributions: a disguised file gets its own message and no retry; the kill switch a neutral one", { skip, timeout: 120000 }, async () => {
  const settings = (enabled) =>
    sql(`set role mv_contributions_owner;
         insert into contributions.settings (singleton, environment, operations_enabled) values (true, 'development', ${enabled})
         on conflict (singleton) do update set environment = 'development', operations_enabled = ${enabled};
         reset role;`);
  settings(true);
  const files = () => sql("select count(*) from contributions.files;").out;
  const { context, page } = await open(w.base, "");
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await page.evaluate(() => document.getElementById("contribuisci").scrollIntoView({ block: "start" }));
    await page.locator('[aria-controls="contrib-materiale"]').click();
    const form = page.locator("#contrib-materiale");
    const status = page.locator("#contrib-file-list .file__status").first();
    await form.locator("#contrib-files").setInputFiles({ name: "finta-foto.jpg", mimeType: "image/jpeg", buffer: Buffer.from("RIFF0000WEBPVP8 " + "x".repeat(200)) });
    await page.waitForFunction(() => /formato accettato/.test(document.querySelector("#contrib-file-list .file__status")?.textContent || ""));
    assert.match(await status.textContent(), /Questo file non è in un formato accettato: JPG, PNG, HEIC o PDF\./);
    assert.equal(await page.locator("#contrib-file-list .file__retry").first().isHidden(), true, "no retry for the same bytes");
    assert.equal(files(), "0", "nothing registered");
    await page.locator("#contrib-file-list .file__remove").first().click();

    // the kill switch, with the page open
    settings(false);
    await form.locator("#contrib-files").setInputFiles({ name: "insegna.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...randomBytes(500)]) });
    await page.waitForFunction(() => /non è disponibile/.test(document.querySelector("#contrib-file-list .file__status")?.textContent || ""));
    assert.match(await status.textContent(), /L’invio non è disponibile in questo momento\./);
    assert.deepEqual(
      await page.evaluate(() => window.LuciAnalytics.log.filter((e) => e.name === "contrib_file").map((e) => e.props.outcome)),
      ["unsupported", "other"],
      "the server's refusal (415) and the switched-off service (503), as closed outcomes"
    );
    await page.locator('[aria-controls="contrib-ricordo"]').click();
    const memory = page.locator("#contrib-ricordo");
    await memory.locator("#r-text").fill("Ricordo le insegne accese.");
    await memory.locator("input[name=consent]").check();
    await memory.locator("button[type=submit]").click();
    await page.waitForFunction(() => /non è disponibile in questo momento/.test(document.querySelector("#contrib-ricordo [data-form-message]")?.textContent || ""));
    assert.equal(sql("select count(*) from contributions.submissions;").out, "0");
    assert.equal(files(), "0");
    assert.deepEqual(errors, [], "no script error");
  } finally {
    await context.close();
    sql("set role mv_contributions_owner; delete from contributions.submissions; delete from contributions.files; delete from contributions.usage; reset role;", { allowError: true });
    settings(true);
  }
});
