import {
  readFileSync,
  writeFileSync,
  existsSync,
  renameSync,
  appendFileSync,
  statSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { readVouchers, post } from "./tally.mjs";
import { paymentReport } from "./report.mjs";
import { cloudFetch, storeFor } from "./store.mjs";
import { syncDebtors } from "./dues.mjs";
import { sync } from "./sync.mjs";
import process from "node:process";
import { parseEnv } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
if (process.platform !== "win32") throw Error("Use Windows on the Tally PC.");
const home = join(process.env.LOCALAPPDATA, "KhataTally");
mkdirSync(home, { recursive: true });
const cfg = JSON.parse(readFileSync("desktop/settings.json", "utf8").replace(/^\uFEFF/, ""));
cfg.preview = !process.argv.includes("--live");
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
if (
  !/^[a-f0-9-]{36}$/i.test(cfg.business) ||
  !cfg.company.trim() ||
  !Number.isInteger(cfg.port) ||
  cfg.port < 1 ||
  cfg.port > 65535 ||
  !/^\d{4}-\d\d-\d\d$/.test(cfg.from) ||
  new Date(cfg.from).toISOString().slice(0, 10) !== cfg.from ||
  cfg.from > today() ||
  !Number.isInteger(cfg.creditDays) ||
  cfg.creditDays < 0 ||
  cfg.creditDays > 365 ||
  (!cfg.push && !cfg.pull) ||
  typeof cfg.push !== "boolean" ||
  typeof cfg.pull !== "boolean" ||
  [cfg.sales, cfg.bank, cfg.cash].some((s) => !s.trim()) ||
  new Set([cfg.sales, cfg.bank, cfg.cash].map((s) => s.trim().toLowerCase())).size !== 3
)
  throw Error("Check settings.json values.");
const env = parseEnv(readFileSync("desktop/public.env", "utf8"));
const url = env.VITE_SUPABASE_URL,
  key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url) || !key || key.startsWith("sb_secret_"))
  throw Error("Provide only a Supabase project URL and public key.");
const file = join(home, new URL(url).hostname + "-" + cfg.business + ".session"),
  logfile = join(home, "sync.log");
function protect(input, decode) {
  const action = decode ? "Unprotect" : "Protect";
  const command = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))`;
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    input: Buffer.from(input).toString("base64"),
    encoding: "utf8",
    windowsHide: true,
  });
  if (r.status !== 0 || !r.stdout)
    throw Error("Cannot access Windows protected session. Run setup as the same Windows user.");
  return Buffer.from(r.stdout, "base64");
}
const storageKey = "khata-desktop";
let cached;
const db = createClient(url, key, {
  global: { fetch: cloudFetch },
  auth: {
    storageKey,
    autoRefreshToken: false,
    persistSession: true,
    detectSessionInUrl: false,
    storage: {
      getItem: (k) => {
        if (k !== storageKey) return null;
        if (cached === undefined)
          cached = existsSync(file) ? protect(readFileSync(file), true).toString() : null;
        return cached;
      },
      setItem: (k, value) => {
        if (k !== storageKey) return;
        writeFileSync(file + ".new", protect(value, false));
        renameSync(file + ".new", file);
        cached = value;
      },
      removeItem: (k) => {
        if (k === storageKey) {
          cached = null;
          rmSync(file, { force: true });
        }
      },
    },
  },
});
if (process.argv.includes("--login")) {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const { error } = await db.auth.signInWithPassword(JSON.parse(raw.trim().replace(/^\uFEFF/, "")));
  if (error) throw Error(error.message);
}
function log(text) {
  const line = new Date().toISOString() + " " + text.replace(/[\r\n]/g, " ");
  console.log(line);
  if (existsSync(logfile) && statSync(logfile).size > 2000000)
    renameSync(logfile, logfile + ".old");
  appendFileSync(logfile, line + "\n");
}
const store = storeFor(db, cfg);
do {
  let bound = false;
  try {
    const { data, error } = await db.auth.getSession();
    if (error || !data.session) throw Error("Login expired. Run setup again.");
    await store.bind();
    bound = true;
    const to = today();
    const ledgers =
      cfg.pull && cfg.importCustomers !== false ? await syncDebtors(cfg, store, to) : null;
    const { rows: remote } = await readVouchers(cfg, to);
    const result = await sync(
      cfg,
      store,
      remote,
      (xml) => post(cfg, xml),
      ledgers?.allowed,
      ledgers?.receiptIndex,
    );
    if (ledgers) for (const k of ["issues", "plans", "done"]) result[k].unshift(...ledgers[k]);
    const payments = paymentReport(result.receipts, cfg.preview);
    const summary = `${ledgers ? ledgers.allowed.size + " linked customers · " : ""}${result.done.length} completed, ${result.plans.length} pending, ${result.issues.length} to review · ${payments.summary}`;
    log(summary);
    if (ledgers) log(ledgers.dues.title + " · " + ledgers.dues.coverage);
    for (const line of payments.lines.slice(0, 100)) log(line);
    for (const s of [...result.issues, ...result.plans, ...result.done]
      .filter((x) => !x.startsWith("Import Receipt "))
      .slice(0, 100))
      log(s);
    await store.heartbeat(
      result.issues.length ? "review" : "online",
      summary + " " + result.issues.slice(0, 2).join(" | "),
    );
  } catch (e) {
    log("Paused: " + e.message);
    if (bound)
      await store.heartbeat("offline", "Check desktop log and Tally connection").catch(() => {});
    if (cfg.preview || process.argv.includes("--once")) process.exitCode = 1;
  }
  if (cfg.preview || process.argv.includes("--once")) break;
  await wait(60000);
} while (true);
