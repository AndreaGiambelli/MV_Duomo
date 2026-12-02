// Helpers for the tests against the real local Supabase (Colima + Supabase
// CLI): npm run test:local. Credentials are the local development ones
// printed by "supabase status"; they stay in memory, are never printed and
// never written outside the temporary directories the tests remove.

import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SUPABASE = join(ROOT, "devtools/node_modules/.bin/supabase");
export const DB_CONTAINER = "supabase_db_mv-duomo";

// the local stack's addresses and keys, or null if it isn't running
export function localStatus() {
  const r = spawnSync(SUPABASE, ["status", "-o", "json"], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) return null;
  try {
    const s = JSON.parse(r.stdout);
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(s.API_URL)) return null; // local only, ever
    return s;
  } catch {
    return null;
  }
}

export function supabaseCli(args) {
  const r = spawnSync(SUPABASE, args, { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`supabase ${args[0]} failed (exit ${r.status})`);
  return r.stdout;
}

// SQL as postgres (or another login) inside the database container
export function sql(query, { user = "postgres", password, allowError = false } = {}) {
  const args = ["exec", "-i"];
  if (password) args.push("-e", `PGPASSWORD=${password}`);
  args.push(DB_CONTAINER, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1");
  // A login other than postgres connects over the container's network
  // address: there the local stack asks for the password (scram-sha-256),
  // like the hosted database. Its loopback (127.0.0.1) is "trust" and would
  // accept any password.
  args.push(...(user === "postgres" ? ["-U", "postgres", "-d", "postgres"] : ["-h", containerAddress(), "-U", user, "-d", "postgres"]));
  const r = spawnSync("docker", args, { input: query, encoding: "utf8" });
  if (r.status !== 0 && !allowError) throw new Error(`psql failed: ${(r.stderr || "").split("\n")[0]}`);
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

let address;
function containerAddress() {
  address ??= execFileSync("docker", ["exec", DB_CONTAINER, "hostname", "-i"], { encoding: "utf8" }).trim().split(/\s+/)[0];
  return address;
}

export function dockerAvailable() {
  try {
    execFileSync("docker", ["inspect", DB_CONTAINER], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
