import { test } from "node:test";
import assert from "node:assert/strict";
import { existingInstance, proof, release } from "./upgrade.mjs";
import { wizard } from "./wizard.mjs";
const secret = "a".repeat(64),
  origin = "http://127.0.0.1:47863";
const cfg = {
  company: "Test company",
  guid: "test-id",
  shop: "Test Shop",
  business: "shop",
  from: "2025-12-04",
  cash: "Cash",
  bank: "Bank",
  sales: "Sales",
  pull: true,
  push: false,
  preview: false,
};
function legacy(opt = {}) {
  const events = [];
  const state = { cfg, paused: false, busy: false, automatic: true, tokens: { local: "test" } };
  const os = {
    open() {
      events.push("opened");
    },
    confirmUpdate: () => {
      events.push("prompt");
      return !opt.cancel;
    },
    legacyOwner: () => "1-2",
    load: () => structuredClone({ ...state, paused: opt.persist === false ? false : state.paused }),
    save(s) {
      Object.assign(state, structuredClone(s));
      events.push("save");
    },
    shortcuts(add) {
      assert.equal(add, true);
      events.push("install");
    },
    closeLegacy(owner) {
      assert.equal(owner, "1-2");
      assert.equal(state.paused, true);
      events.push("close");
    },
  };
  async function request(url, init) {
    const path = new URL(url).pathname;
    if (path.startsWith("/check/"))
      return new Response(opt.bad ? "bad" : proof(secret, path), {
        headers: opt.version ? { "X-Khata-Release": opt.version } : {},
      });
    if (path === "/")
      return new Response(
        ["1.2", "1.3", "1.4", "1.4.1", "1.4.2", "1.5"].includes(opt.version)
          ? "<title>Khata Connect</title>TALLYPRIME • v" + opt.version
          : "<title>Khata Connect</title>Review details (up to 100 entries)",
      );
    if (path === "/open") {
      assert.equal(init.method, "POST");
      assert.equal(init.headers.Origin, origin);
      assert.equal(init.headers["X-Khata"], secret);
      events.push("opened");
      return new Response("Opening");
    }
    assert.equal(path, "/api");
    assert.equal(init.headers.Origin, origin);
    assert.equal(init.headers["X-Khata"], secret);
    const a = JSON.parse(init.body).action;
    events.push(a);
    if (a === "pause") state.paused = !opt.refuse;
    return Response.json({ cfg, paused: state.paused, busy: false });
  }
  return { events, state, os, start: () => existingInstance(os, origin, secret, request) };
}
test("verified legacy upgrade pauses, checks persisted state, then retires just the old connector", async () => {
  const env = legacy();
  assert.equal(await env.start(), "replace");
  assert.deepEqual(env.events, ["prompt", "status", "pause", "status", "close"]);
});
test("never closes an unknown, declined, active or unsaved instance", async () => {
  const cancelled = legacy({ cancel: true });
  assert.equal(await cancelled.start(), "cancelled");
  assert.deepEqual(cancelled.events, ["prompt"]);
  for (const options of [
    { bad: true },
    { version: "future" },
    { refuse: true },
    { persist: false },
  ]) {
    const env = legacy(options);
    await assert.rejects(env.start);
    assert(!env.events.includes("close"));
  }
  const current = legacy({ version: release });
  assert.equal(await current.start(), "opened");
  assert.deepEqual(current.events, ["opened"]);
});
test("old saved connection stays paused across upgrade, previews date and bank edits, then resumes once", async () => {
  const env = legacy(),
    runs = [];
  await env.start();
  const fake = () => ({
    run: async (c) => {
      runs.push(c);
      return { time: new Date().toISOString() };
    },
  });
  const app = wizard(env.os, fake, true);
  assert(env.events.includes("install"));
  assert.equal(app.view().paused, true);
  await app.tick();
  await app.action({ action: "sync" });
  assert.equal(runs.length, 0);
  const edits = { from: "2025-04-01", bank: "Test bank" };
  await app.action({ action: "check", ...edits });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].preview, true);
  assert.equal(env.state.cfg.from, "2025-12-04");
  await app.action({ action: "sync", ...edits, bank: "Other" });
  assert.equal(app.view().paused, true);
  assert.equal(runs.length, 1);
  await app.action({ action: "sync", ...edits });
  assert.equal(runs.length, 2);
  assert.equal(runs[1].preview, false);
  assert.equal(runs[1].bank, edits.bank);
  assert.equal(env.state.cfg.from, edits.from);
  assert.equal(env.state.tokens.local, "test");
  assert.equal(env.state.cfg.push, false);
  assert.equal(env.state.paused, false);
  assert.equal(wizard(env.os, fake).view().upgrading, false);
});
test("two-way saved connections require separate confirmation before resuming", async () => {
  const env = legacy(),
    writes = [];
  env.state.cfg = { ...cfg, push: true };
  const app = wizard(env.os, () => ({
    run: async (c) => {
      if (!c.preview) writes.push(c);
      return { time: new Date().toISOString() };
    },
  }));
  await app.action({ action: "check", from: "2025-04-01" });
  assert.match(app.view().fault, /two-way/);
  await app.action({ action: "check" });
  await app.action({ action: "sync" });
  assert.match(app.view().fault, /Confirm/);
  assert.equal(writes.length, 0);
  await app.action({ action: "sync", confirmWrite: true });
  assert.equal(writes.length, 1);
});

test("v1.2 is recognised and upgraded without signing the shop out", async () => {
  const old = legacy({ version: "1.2" });
  assert.equal(await old.start(), "replace");
  assert.equal(old.state.tokens.local, "test");
  assert.equal(old.state.paused, true);
});

test("v1.3 balance users can upgrade to the paid history preview", async () => {
  const old = legacy({ version: "1.3" });
  assert.equal(await old.start(), "replace");
  assert.equal(old.state.tokens.local, "test");
  assert.equal(old.state.paused, true);
});

test("v1.4 can upgrade without signing the shop out", async () => {
  const old = legacy({ version: "1.4" });
  assert.equal(await old.start(), "replace");
  assert.equal(old.state.tokens.local, "test");
  assert.equal(old.state.paused, true);
});

test("scheduled retries recover from disconnection and never overlap a running check", async () => {
  const env = legacy();
  env.state.release = release;
  let runs = 0,
    finish;
  const app = wizard(env.os, () => ({
    run: async () => {
      runs++;
      if (runs === 1) throw Error("Tally offline");
      if (runs === 2) throw Error("Internet offline");
      return await new Promise((resolve) => {
        finish = resolve;
      });
    },
  }));
  await app.tick();
  assert.match(app.view().fault, /Tally offline/);
  await app.tick();
  assert.match(app.view().fault, /Internet offline/);
  const complete = app.tick();
  await app.tick();
  await assert.rejects(app.action({ action: "sync" }), /in progress/);
  assert.equal(runs, 3);
  finish({ summary: "recovered" });
  await complete;
  assert.equal(app.view().fault, "");
  assert.equal(app.view().report.summary, "recovered");
  assert.equal(app.view().busy, false);
});

import { launcher } from "./launch.mjs";
test("upgrades v1.4 through v1.5 to a paused preview", async () => {
  for (const version of ["1.4", "1.4.1", "1.4.2", "1.5"]) {
    const old = legacy({ version });
    assert.equal(await old.start(), "replace");
    assert.equal(old.state.paused, true);
    assert.equal(old.state.tokens.local, "test");
  }
});
test("a silent default launch retries with Edge, stale tabs cannot acknowledge it", async () => {
  const calls = [];
  const os = {
    open(url, target) {
      calls.push(target);
      assert.equal(new URL(url).origin, origin);
      const id = new URL(url).hash.split(".")[1];
      assert.match(id, /^[a-f0-9]{32}$/);
      panel.acknowledge(target === "edge" ? id : "stale");
    },
    browserError() {
      calls.push("error");
    },
  };
  const panel = launcher(os, origin, secret, 15);
  await Promise.all([panel.open(), panel.open()]);
  assert.deepEqual(calls, ["default", "edge"]);
});
test("failed launches are visible and a second click can open the same running connector", async () => {
  let fail = true;
  const calls = [];
  const panel = launcher(
    {
      open(url, target) {
        calls.push(target);
        if (fail) throw Error("missing browser");
        panel.acknowledge(url.split(".").at(-1));
      },
      browserError() {
        calls.push("error");
      },
    },
    origin,
    secret,
    15,
  );
  await panel.open();
  fail = false;
  await panel.open();
  assert.deepEqual(calls, ["default", "edge", "chrome", "error", "default"]);
});
