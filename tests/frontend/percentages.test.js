// The poll's percentages (js/participation-service.js, Participation.percentages):
// whole numbers adding up to 100 with the largest remainder method. The
// browser file runs here in a sandbox with a stand-in for window.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("../../js/participation-service.js", import.meta.url), "utf8");
const sandbox = { window: {}, URLSearchParams, console, crypto: globalThis.crypto, btoa, setTimeout, clearTimeout };
vm.runInNewContext(code, sandbox);
const { percentages, CHOICES } = sandbox.window.Participation;
const C = ["permanente", "occasioni", "no", "indeciso"];
const of = (a, b, c, d) => percentages({ permanente: a, occasioni: b, no: c, indeciso: d });
const sum = (p) => Object.values(p).reduce((a, b) => a + b, 0);
const plain = (o) => JSON.parse(JSON.stringify(o));

test("the case seen in manual testing: 101% becomes 100%", () => {
  // 10, 11, 10, 8 of 39: 25.64 / 28.21 / 25.64 / 20.51, rounded one by one
  // 26 + 28 + 26 + 21 = 101 (the old Math.round per answer)
  const naive = [10, 11, 10, 8].map((n) => Math.round((n * 100) / 39));
  assert.deepEqual(naive, [26, 28, 26, 21]);
  const p = of(10, 11, 10, 8);
  assert.equal(sum(p), 100);
  // floors 25/28/25/20 = 98; the two points go to the largest remainders
  // (.64 and .64, tied: the first answer first), not to .21 or .51
  assert.deepEqual(plain(p), { permanente: 26, occasioni: 28, no: 26, indeciso: 20 });
});

test("always 100 with at least one vote, each share within 1 of the exact value", () => {
  let seed = 7;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  for (let i = 0; i < 5000; i++) {
    const counts = [rnd(50), rnd(500), rnd(7), rnd(3000)];
    if (counts.every((c) => c === 0)) counts[0] = 1;
    const total = counts.reduce((a, b) => a + b, 0);
    const p = of(...counts);
    assert.equal(sum(p), 100, String(counts));
    C.forEach((c, j) => {
      const exact = (counts[j] * 100) / total;
      assert.ok(p[c] >= Math.floor(exact) && p[c] <= Math.ceil(exact), `${counts} ${c}`);
    });
  }
});

test("ties: equal counts get equal shares where possible, deterministic otherwise", () => {
  assert.deepEqual(plain(of(1, 1, 1, 1)), { permanente: 25, occasioni: 25, no: 25, indeciso: 25 });
  // three equal thirds: the missing point goes to the first answer, every time
  const thirds = of(1, 1, 1, 0);
  assert.deepEqual(plain(thirds), { permanente: 34, occasioni: 33, no: 33, indeciso: 0 });
  assert.deepEqual(plain(of(1, 1, 1, 0)), plain(thirds));
  // same remainder, different counts: the larger count first
  assert.deepEqual(plain(of(1, 2, 0, 0)), { permanente: 33, occasioni: 67, no: 0, indeciso: 0 });
  assert.equal(sum(of(2, 2, 2, 1)), 100);
});

test("zero votes, zero shares", () => {
  assert.deepEqual(plain(of(0, 0, 0, 0)), { permanente: 0, occasioni: 0, no: 0, indeciso: 0 });
  assert.deepEqual(plain(percentages({})), { permanente: 0, occasioni: 0, no: 0, indeciso: 0 });
  assert.deepEqual(plain(percentages(null)), { permanente: 0, occasioni: 0, no: 0, indeciso: 0 });
  // an answer with no vote never gets a point
  const p = of(0, 1, 2, 0);
  assert.deepEqual([p.permanente, p.indeciso], [0, 0]);
  assert.equal(sum(p), 100);
});

test("one answer only, and very uneven polls", () => {
  assert.deepEqual(plain(of(0, 20, 0, 0)), { permanente: 0, occasioni: 100, no: 0, indeciso: 0 });
  const p = of(9997, 1, 1, 1);
  assert.equal(sum(p), 100);
  assert.equal(p.permanente, 100);
});

test("the counts themselves are not changed", () => {
  const counts = { permanente: 25, occasioni: 27, no: 24, indeciso: 19 };
  percentages(counts);
  assert.deepEqual(counts, { permanente: 25, occasioni: 27, no: 24, indeciso: 19 });
  assert.deepEqual([...CHOICES], C);
});
