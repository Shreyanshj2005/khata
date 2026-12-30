import { JSDOM } from "jsdom";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

test("packaged connector searches past 699 sales and previews while paused", async () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "khata-ui-")),
    root = "http://127.0.0.1:47863/";
  const marker = join(dir, "KhataConnect", "instance");
  fs.writeFileSync(join(dir, "ready"), "test-company");
  const voucher = (type, number, content = "") =>
    `<VOUCHER><GUID>id-${number}</GUID><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${number}</VOUCHERNUMBER><DATE>20251220</DATE>${content}</VOUCHER>`;
  fs.writeFileSync(
    join(dir, "vouchers.xml"),
    Array.from({ length: 699 }, (_, i) => voucher("Sales", 3000 + i)).join("") +
      voucher(
        "Receipt",
        "R-7",
        `<PARTYLEDGERNAME>Cash</PARTYLEDGERNAME><LEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-12</AMOUNT></LEDGERENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>Sample Customer</LEDGERNAME><AMOUNT>12</AMOUNT><BILLALLOCATIONS.LIST><NAME>3689</NAME><BILLTYPE>On Account</BILLTYPE><AMOUNT>12</AMOUNT></BILLALLOCATIONS.LIST></LEDGERENTRIES.LIST>`,
      ) +
      voucher("Payment", "PAY-9"),
  );
  // A single-entry Receipt with Cash as Account. Tally initially
  // returns just its header, including on the filtered history query.
  const xml = fs.readFileSync(join(dir, "vouchers.xml"), "utf8");
  const detail = `<LEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-30000.00</AMOUNT></LEDGERENTRIES.LIST>
    <LEDGERENTRIES.LIST><LEDGERNAME>Sample Customer</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>30000.00</AMOUNT></LEDGERENTRIES.LIST>`;
  fs.writeFileSync(join(dir, "details.xml"), detail);
  const cash = voucher("Receipt", "4358", "<PARTYLEDGERNAME>Cash</PARTYLEDGERNAME><!--details-->");
  const child = spawn(
    process.execPath,
    ["--import", "./simulate.mjs", process.env.KHATA_TEST_APP || "dist/app.cjs", "--background"],
    {
      cwd: import.meta.dirname,
      env: { ...process.env, LOCALAPPDATA: dir, SystemRoot: dir },
      stdio: "inherit",
    },
  );
  let window;
  try {
    for (let n = 0; n < 150 && !fs.existsSync(marker); n++) await wait(50);
    const token = fs.readFileSync(marker, "utf8");
    const html = await (await fetch(root)).text();
    window = new JSDOM(html, {
      url: root + "#" + token,
      runScripts: "dangerously",
      beforeParse(win) {
        win.fetch = (url, init) =>
          fetch(new URL(url, root), {
            ...init,
            headers: { ...init.headers, Origin: root.slice(0, -1) },
          });
      },
    }).window;
    const el = (id) => window.document.getElementById(id);
    async function until(ok) {
      for (let n = 0; n < 250; n++) {
        if (ok() && !el("preview").disabled) return;
        await wait(30);
      }
      assert.fail(
        el("error").textContent + " " + el("title").textContent + " " + el("waiting").textContent,
      );
    }
    await until(() => !el("login").hidden);
    el("email").value = "client@example.org";
    el("password").value = "mock-only";
    el("login").querySelector("button").click();
    await until(() => el("company").value === "Gupta Retail");
    el("from").value = "2025-12-04";
    el("preview").click();
    await until(() => !el("payments").hidden && !el("approve").hidden);
    assert.match(el("summary").textContent, /Sales read: 699/);
    assert.match(el("reasons").textContent, /699 × Sales without ledger lines/);
    assert.match(window.document.querySelector("header").textContent, /v1\.5\.1/);
    assert.match(
      el("paymentStats").textContent,
      /Receipts read: 1.*History ready: 1.*History only: 1.*Review: 0/,
    );
    assert.match(
      el("paymentList").textContent,
      /Receipt R-7.*HISTORY READY.*On Account.*Sample Customer.*12.00/,
    );
    el("query").value = "20/12/2025";
    el("query").dispatchEvent(new window.Event("input"));
    assert.match(el("paymentList").textContent, /Receipt R-7/);
    el("includeOther").click();
    assert.match(el("matches").textContent, /of 701/);
    el("query").value = "PAY-9";
    el("query").dispatchEvent(new window.Event("input"));
    assert.match(el("paymentList").textContent, /Payment PAY-9.*not imported/);
    for (const name of ["written", "imported"]) assert.equal(fs.existsSync(join(dir, name)), false);
    assert.match(el("dueTitle").textContent, /preview/);
    assert.match(el("dueRows").textContent, /Sample Customer.*Paid.*12.00[\s\S]*1,250.50/);
    assert.match(el("paidStats").textContent, /2025-04-01/);
    assert(!fs.existsSync(join(dir, "dues.json")));
    el("automatic").checked = false;
    el("connect").click();
    await until(() => !el("live").hidden);
    assert.equal(JSON.parse(fs.readFileSync(join(dir, "dues.json"), "utf8")).entries[0][1], 125050);
    assert.equal(
      JSON.parse(fs.readFileSync(join(dir, "dues.json"), "utf8")).history.rows[0][3],
      1200,
    );
    const stored = () => fs.readFileSync(join(dir, "dues.json"), "utf8");
    const before = stored();
    assert.deepEqual(JSON.parse(before).history.guids, ["id-r-7"]);
    el("query").value = "R-7";
    el("query").dispatchEvent(new window.Event("input"));
    assert.match(el("paymentStats").textContent, /History saved: 1.*Review: 0/);
    assert.match(el("paymentList").textContent, /HISTORY SAVED.*No bill adjusted/);
    fs.writeFileSync(join(dir, "empty-debtors"), "true");
    el("sync").click();
    await until(() => el("dueTitle").textContent.includes("previous web results kept"));
    assert.equal(stored(), before);
    fs.rmSync(join(dir, "empty-debtors"));
    fs.rmSync(join(dir, "ready"));
    el("sync").click();
    await until(() => el("title").textContent.includes("Connection needs attention"));
    assert.match(el("dueTitle").textContent, /Previous check/);
    assert.equal(stored(), before);
    fs.writeFileSync(join(dir, "ready"), "test-company");
    el("sync").click();
    await until(() => el("dueTitle").textContent.includes("Tally balances saved"));
    assert.deepEqual(JSON.parse(stored()).history, JSON.parse(before).history);
    assert.equal(el("error").textContent, "");
    // Change the source between polls, as on a PC upgrading from v1.5.
    fs.writeFileSync(join(dir, "vouchers.xml"), xml + cash);
    for (let run = 0; run < 2; run++) {
      const last = JSON.parse(stored()).checkedAt;
      el("sync").click();
      await until(
        () =>
          !el("sync").disabled &&
          JSON.parse(stored()).checkedAt !== last &&
          el("paymentStats").textContent.includes("History saved: 2"),
      );
      el("query").value = "4358";
      el("query").dispatchEvent(new window.Event("input"));
      assert.match(
        el("paymentList").textContent,
        /Receipt 4358.*HISTORY SAVED.*No bill reference.*Sample Customer.*30,000.00/,
      );
      const snap = JSON.parse(stored());
      assert.equal(snap.entries[0][1], 125050);
      assert.equal(snap.history.rows.length, 2);
      assert.deepEqual(
        snap.history.rows.filter((r) => r[2] === "4358"),
        [[snap.entries[0][0], "2025-12-20", "4358", 3000000]],
      );
      assert.equal(fs.existsSync(join(dir, "unexpected-post")), false);
    }
    el("query").value = "R-7";
    el("query").dispatchEvent(new window.Event("input"));
    el("pause").click();
    await until(() => !el("check").hidden);
    for (const name of ["written", "imported"]) fs.rmSync(join(dir, name), { force: true });
    el("checkFrom").value = "2025-04-01";
    el("checkBank").value = "Sample Bank";
    el("check").click();
    await until(() => el("summary").textContent.includes("Preview only"));
    assert.equal(el("title").textContent, "Sync paused");
    assert.equal(el("jumpResume").hidden, false);
    assert.equal(el("sync").textContent, "Save settings & resume sync");
    assert.match(el("paymentList").textContent, /Receipt R-7/);
    for (const name of ["written", "imported"]) assert.equal(fs.existsSync(join(dir, name)), false);
    el("checkBank").value = "Unreviewed";
    el("sync").click();
    await until(() => el("error").textContent.includes("Check payments again"));
    assert.equal(el("title").textContent, "Sync paused");
    el("checkBank").value = "Sample Bank";
    el("sync").click();
    await until(() => el("info").textContent.includes("Sample Bank") && el("check").hidden);
    assert.match(el("info").textContent, /2025-04-01/);
    assert.equal(el("jumpResume").hidden, true);
    assert.equal(el("sync").textContent, "Sync now");
  } finally {
    window?.close();
    child.kill();
    if (child.exitCode === null && child.signalCode === null)
      await new Promise((resolve) => child.once("exit", resolve));
    fs.rmSync(dir, { force: true, recursive: true });
  }
});
