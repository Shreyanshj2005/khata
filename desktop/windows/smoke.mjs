import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
const dir = fs.mkdtempSync(join(tmpdir(), "khata-"));
const file = join(dir, "KhataConnect", "instance");
const root = "http://127.0.0.1:47863/";
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
let child;
async function start() {
  fs.rmSync(file, { force: true });
  child = spawn(process.execPath, ["--import", "./simulate.mjs", "dist/app.cjs", "--background"], {
    env: { ...process.env, LOCALAPPDATA: dir, SystemRoot: dir },
    stdio: "inherit",
  });
  for (let i = 0; i < 80 && !fs.existsSync(file); i++) await wait(100);
  assert(fs.existsSync(file));
  const token = fs.readFileSync(file, "utf8");
  assert.equal(
    (
      await fetch(root + "api", {
        method: "POST",
        headers: { "x-khata": token, Origin: "https://example.org" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(root + "api", {
        method: "POST",
        headers: { Origin: root.slice(0, -1) },
      })
    ).status,
    403,
  );
  const page = await browser.newPage({ viewport: { width: 470, height: 870 } });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto(root + "#" + token);
  return page;
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill();
    await new Promise((r) => child.once("exit", r));
  }
}
try {
  let p = await start();
  const click = (id) => p.click("#" + id),
    see = (s) => p.getByText(s, { exact: false }).first().waitFor();
  await p.fill("#email", "client@example.org");
  await p.fill("#password", "mock-only");
  await p.click("#login button");
  await see("Open TallyPrime and load");
  fs.writeFileSync(join(dir, "ready"), "A");
  await click("scan");
  await click("preview");
  await see("Review your first sync");
  await see("Customers: 1");
  assert(!fs.existsSync(join(dir, "imported")));
  assert(!fs.existsSync(join(dir, "written")));
  assert(!fs.existsSync(join(dir, "KhataConnect", "account.dat")));
  await p.screenshot({ path: join(dir, "review.png"), fullPage: true });

  await click("connect");
  await see("Last completed check");
  assert(fs.existsSync(join(dir, "written")));
  assert(fs.existsSync(join(dir, "imported")));
  await click("pause");
  await see("Sync paused");
  await p.close();
  await stop();
  p = await start();
  await see("Sync paused");
  fs.writeFileSync(join(dir, "ready"), "B");
  await click("sync");
  await see("Reopen the linked Tally company");
  fs.writeFileSync(join(dir, "ready"), "A");
  await click("sync");
  await see("Last completed check");
  p.on("dialog", (d) => d.accept());
  await click("disconnect");
  await p.waitForSelector("#login:visible");
  assert(!fs.existsSync(join(dir, "KhataConnect", "account.dat")));
  console.log(
    "PASS browser wizard, no writes in preview, pause/restart, company mismatch, recovery, disconnect, origin and token checks",
    dir,
  );
} catch (e) {
  console.error(e);
  process.exitCode = 1;
  for (const p of browser.contexts().flatMap((c) => c.pages()))
    console.log((await p.innerText("body")).slice(0, 800));
} finally {
  await stop();
  await browser.close();
}
