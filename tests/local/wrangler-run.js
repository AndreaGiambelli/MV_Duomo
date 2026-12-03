// Runs the backend in Cloudflare's runtime (wrangler pages dev, workerd) on
// a temporary copy of the project, for the poll's integration and browser
// tests. Each module's binding gets a local connection string through the
// environment, never a file of the repository.

import { spawn } from "node:child_process";
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./helpers.js";
import { MODULE_DATABASE } from "../../backend/shared/config.js";

const WRANGLER = join(ROOT, "devtools/node_modules/.bin/wrangler");
const dirs = [];
export const cleanup = () => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));

export const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

export const connectionEnv = (passwords, { port = 54322 } = {}) =>
  Object.fromEntries(
    Object.entries(MODULE_DATABASE).map(([m, { binding, role }]) => [
      `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${binding}`,
      `postgresql://${role}:${passwords[m] ?? "x-unused"}@127.0.0.1:${port}/postgres`,
    ])
  );

// vars: written to the copy's .dev.vars; withSite: the built site in dist/;
// siteDir: another built site instead
export async function startWrangler(vars, hyperdriveEnv, { withSite = false, siteDir = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mv-poll-"));
  dirs.push(dir);
  for (const part of ["functions", "backend", "wrangler.toml", "package.json", "node_modules"]) cpSync(join(ROOT, part), join(dir, part), { recursive: true });
  if (siteDir) {
    cpSync(siteDir, join(dir, "dist"), { recursive: true });
  } else if (withSite) {
    if (!existsSync(join(ROOT, "dist/le-luci-in-duomo/index.html"))) throw new Error("build the site first: python3 scripts/build.py");
    cpSync(join(ROOT, "dist"), join(dir, "dist"), { recursive: true });
  } else {
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist/index.html"), "<!doctype html><title>static</title>");
  }
  writeFileSync(join(dir, ".dev.vars"), Object.entries(vars).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  const port = await freePort();
  const child = spawn(WRANGLER, ["pages", "dev", "dist", "--port", String(port), "--ip", "127.0.0.1"], {
    cwd: dir,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1", ...hyperdriveEnv },
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160 && child.exitCode === null; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    base,
    output: () => output,
    stop: () => new Promise((resolve) => (child.exitCode !== null ? resolve() : (child.once("exit", resolve), child.kill("SIGINT")))),
  };
}
