import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { collection, post, voucher, parse, unpack, confirmed } from "./tally.mjs";
import { sync } from "./sync.mjs";
const cfg = {
  business: "shop",
  company: "Shop & Sons",
  port: 9000,
  sales: "Sales",
  bank: "Bank",
  cash: "Cash",
  from: "2026-01-01",
  push: true,
  pull: true,
  preview: false,
};
const b = {
  id: "41000000-0000-4000-8000-000000000001",
  party: "Ram & Co",
  number: "B1",
  date: "2026-12-23",
  amount: 150.25,
  description: "Test",
};
const p = { id: "41000000-0000-4000-8000-000000000002", date: b.date, ledger: "Cash", amount: 50 };
const ok = "<RESPONSE><CREATED>1</CREATED><ERRORS>0</ERRORS></RESPONSE>";
const wrap = (s) =>
  "<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>" +
  s +
  "</COLLECTION></DATA></BODY></ENVELOPE>";
function remote(pmt, external = false) {
  let xml = voucher(cfg, b, pmt)
    .match(/<VOUCHER .*?<\/VOUCHER>/s)[0]
    .replace("<DATE>", "<GUID>" + (pmt ? "guid2" : "guid1") + '</GUID><DATE TYPE="Date">');
  if (external) xml = xml.replace(/REMOTEID="[^"]+"/, "").replace(/\[KH:.*?\]/, "");
  return unpack(parse(wrap(xml)))[0];
}
function fake(empty = false) {
  const state = {
    customers: [{ id: "customer", name: b.party }],
    bills: empty
      ? []
      : [
          {
            id: b.id,
            bill_number: b.number,
            bill_date: b.date,
            customer_id: "customer",
            total_amount: b.amount,
            description: b.description,
          },
        ],
    payments: empty ? [] : [{ ...p, bill_id: b.id, payment_method: "cash" }],
    journal: [],
  };
  return {
    state,
    snapshot: async () => state,
    reserve: async (doc_key, signature) => {
      if (state.journal.some((j) => j.doc_key === doc_key)) return false;
      state.journal.push({ doc_key, signature, state: "sending" });
      return true;
    },
    finish: async (k, s) => {
      state.journal.find((j) => j.doc_key === k).state = s;
    },
    inbound: async (r, c, id, key) => {
      if (r.type === "Sales")
        state.bills.push({
          bill_number: r.number,
          customer_id: c,
          id: "new",
          bill_date: r.date,
          request_key: key,
        });
      else
        state.payments.push({
          id: "newpay",
          bill_id: id,
          amount: r.amount,
          date: r.date,
          request_key: key,
        });
    },
  };
}
test("local HTTP adapter scopes the company and reads UTF-16 responses", async () => {
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const x of req) raw += x;
    assert.match(raw, /Shop &amp; Sons/);
    res.end(Buffer.from("\ufeff" + (raw.includes("Export") ? wrap("") : ok), "utf16le"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const c = { ...cfg, port: server.address().port };
    assert.deepEqual(unpack(await post(c, collection(c, b.date))), []);
    assert.equal(confirmed(await post(c, voucher(c, b))), true);
  } finally {
    server.close();
  }
});
test("sale then receipt, repeated polling and restart do not re-post", async () => {
  const db = fake(),
    out = [];
  const send = async (x) => {
    out.push(x);
    return parse(ok);
  };
  assert.equal((await sync(cfg, db, [], send)).done.length, 2);
  assert.match(out[0], /VCHTYPE="Sales"/);
  assert.match(out[1], /VCHTYPE="Receipt"/);
  const next = await sync(cfg, db, [remote(), remote(p)], send);
  assert.deepEqual(next.issues, []);
  assert.equal(out.length, 2);
});
test("lost response pauses posting until Tally marker reconciles", async () => {
  const db = fake();
  let count = 0;
  const send = async () => {
    count++;
    throw Error("timeout");
  };
  await sync(cfg, db, [], send);
  await sync(cfg, db, [], send);
  assert.equal(count, 1);
  const result = await sync(cfg, db, [remote()], async () => parse(ok));
  assert.equal(result.done.length, 1);
  assert.equal(db.state.journal[0].state, "done");
});
test("incoming Tally sale and receipt do not echo back", async () => {
  const db = fake(true),
    input = [remote(undefined, true), remote(p, true)];
  const send = async () => assert.fail("unexpected outbound");
  for (let i = 0; i < 3; i++) await sync(cfg, db, input, send);
  assert.equal(db.state.bills.length, 1);
  assert.equal(db.state.payments.length, 1);
  assert.equal(db.state.journal.length, 2);
});
test("preview does not write to either ledger or journal", async () => {
  const db = fake();
  await sync({ ...cfg, preview: true }, db, [], async () => assert.fail());
  assert.equal(db.state.journal.length, 0);
});
test("bad import result blocks receipt and further retries", async () => {
  const db = fake();
  let writes = 0;
  for (let i = 0; i < 2; i++)
    await sync(cfg, db, [], async () => {
      writes++;
      return parse("<RESPONSE><ERRORS>1</ERRORS></RESPONSE>");
    });
  assert.equal(writes, 1);
  assert.equal(db.state.journal[0].state, "review");
});
test("ambiguous customer and invalid XML are rejected", async () => {
  assert.throws(() => parse("<!DOCTYPE x><x/>"));
  assert.throws(() => unpack(parse("<RESPONSE>no company</RESPONSE>")));
  const db = fake();
  db.state.customers.push({ id: "other", name: b.party });
  assert.ok((await sync(cfg, db, [], async () => assert.fail())).issues.length);
  assert.equal(db.state.journal.length, 0);
});
test("concurrent connectors reserve only once", async () => {
  const db = fake();
  let n = 0;
  const run = () =>
    sync(cfg, db, [], async () => {
      n++;
      return parse(ok);
    });
  await Promise.all([run(), run()]);
  assert.equal(n, 2);
});
test("inbound sale is saved before associated receipt in a single poll", async () => {
  const db = fake(true),
    writes = [];
  db.inbound = async (r, customer, bill) => {
    writes.push([r.type, bill]);
    return "created-bill";
  };
  await sync(cfg, db, [remote(p, true), remote(undefined, true)], async () => assert.fail());
  assert.deepEqual(writes, [
    ["Sales", undefined],
    ["Receipt", "created-bill"],
  ]);
});
test("a changed incoming voucher is held for review", async () => {
  const db = fake(true),
    v = remote(undefined, true);
  await sync(cfg, db, [v], async () => assert.fail());
  const res = await sync(cfg, db, [{ ...v, amount: 20 }], async () => assert.fail());
  assert.match(res.issues.join(" "), /changed/);
  assert.equal(db.state.bills.length, 1);
});
test("lost Tally server does not masquerade as an empty collection", async () => {
  const s = createServer();
  await new Promise((resolve) => s.listen(0, "127.0.0.1", resolve));
  const c = { ...cfg, port: s.address().port };
  await new Promise((resolve) => s.close(resolve));
  await assert.rejects(post(c, collection(c, b.date)));
});

import { debtorCollection, debtors, importLedgers, mobile } from "./ledgers.mjs";
const debtorXml = wrap(
  `<LEDGER NAME="Ram &amp; Co"><GUID>abc</GUID><LEDGERMOBILE>+91 98765 43210</LEDGERMOBILE><BILLCREDITPERIOD>15 Days</BILLCREDITPERIOD><ADDRESS.LIST TYPE="String"><ADDRESS>Shop 1</ADDRESS><ADDRESS>Delhi</ADDRESS></ADDRESS.LIST><PARTYGSTIN>09ABCDE1234F1Z5</PARTYGSTIN><OPENINGBALANCE>-7500</OPENINGBALANCE></LEDGER>`,
);
test("fetches only debtors and their subgroups, reads GST, address and credit days", () => {
  const request = debtorCollection(cfg);
  assert.match(request, /\$\$GroupSundryDebtors/);
  assert.match(request, /<BELONGSTO>Yes/);
  assert.match(request, /Shop &amp; Sons/);
  assert.deepEqual(debtors(parse(debtorXml)), [
    {
      name: b.party,
      guid: "abc",
      mobile: "9876543210",
      days: 15,
      address: "Shop 1, Delhi",
      gstin: "09ABCDE1234F1Z5",
    },
  ]);
});
test("does not combine numbers or guess a landline", () => {
  assert.equal(mobile("09876543210"), "9876543210");
  assert.equal(mobile("9876543210,9876543211"), "");
  assert.equal(mobile("011-23567890"), "");
  assert.equal(debtors(parse(wrap('<LEDGER NAME="A"><GUID>1</GUID></LEDGER>')))[0].mobile, "");
});
test("ledger creates customer before first incoming sale and supplies credit period", async () => {
  const db = fake(true);
  db.state.customers = [];
  db.customerLinks = async () => [];
  db.importCustomers = async (rows) =>
    rows.map((r) => {
      db.state.customers.push({ name: r.name, id: "auto" });
      return { guid: r.guid, id: "auto", action: "create" };
    });
  const ledgers = await importLedgers(cfg, db, debtors(parse(debtorXml)));
  const writes = [];
  db.inbound = async (r, id) => writes.push([id, r.creditDays]);
  await sync(cfg, db, [remote(undefined, true)], async () => assert.fail(), ledgers.allowed);
  assert.deepEqual(writes, [["auto", 15]]);
});
test("duplicate or conflicting ledgers cannot attach a bill by name", async () => {
  const db = fake(true);
  db.customerLinks = async () => [];
  const rows = debtors(parse(debtorXml));
  const input = await importLedgers(cfg, db, [...rows, ...rows]);
  assert.equal(input.allowed.size, 0);
  await sync(cfg, db, [remote(undefined, true)], async () => assert.fail(), input.allowed);
  assert.equal(db.state.bills.length, 0);
});
test("unchanged ledger skips database writes", async () => {
  const db = fake(true);
  db.customerLinks = async () => [
    {
      guid: "abc",
      customer_id: "customer",
      ledger_name: b.party,
      address: "Shop 1, Delhi",
      gstin: "09ABCDE1234F1Z5",
      source_mobile: "9876543210",
      credit_days: 15,
    },
  ];
  const input = await importLedgers(cfg, db, debtors(parse(debtorXml)));
  assert.equal(input.allowed.get("ram & co").id, "customer");
  assert.equal(input.done.length, 0);
});
test("preview includes new debtor and their sale with no writes", async () => {
  const db = fake(true);
  db.state.customers = [];
  db.customerLinks = async () => [];
  db.importCustomers = async () => [{ guid: "abc", id: null, action: "create" }];
  const preview = { ...cfg, preview: true };
  const input = await importLedgers(preview, db, debtors(parse(debtorXml)));
  const result = await sync(
    preview,
    db,
    [remote(undefined, true)],
    async () => assert.fail(),
    input.allowed,
  );
  assert.equal(input.plans.length, 1);
  assert.equal(result.plans.length, 1);
  assert.equal(db.state.journal.length, 0);
});
function singleEntry(header, refType = "Agst Ref") {
  return unpack(
    parse(
      wrap(`<VOUCHER><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><VOUCHERNUMBER>R7</VOUCHERNUMBER><DATE>20261223</DATE><GUID>receipt7</GUID><PARTYLEDGERNAME>${header}</PARTYLEDGERNAME>
 <LEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-35.00</AMOUNT></LEDGERENTRIES.LIST>
 <LEDGERENTRIES.LIST><LEDGERNAME>Ram &amp; Co</LEDGERNAME><AMOUNT>35.00</AMOUNT><BILLALLOCATIONS.LIST><NAME>B1</NAME><BILLTYPE>${refType}</BILLTYPE><AMOUNT>35.00</AMOUNT></BILLALLOCATIONS.LIST></LEDGERENTRIES.LIST></VOUCHER>`),
    ),
  )[0];
}
test("single-entry receipt with cash header or missing header imports only once", async () => {
  for (const header of ["Cash", ""]) {
    const db = fake();
    db.state.payments = [];
    const r = singleEntry(header);
    for (let i = 0; i < 2; i++)
      await sync({ ...cfg, push: false, cash: "CASH" }, db, [r], assert.fail);
    assert.equal(db.state.payments.length, 1);
    assert.equal(db.state.payments[0].bill_id, b.id);
    assert.equal(db.state.payments[0].amount, 35);
  }
});
test("conflicting party, unmapped ledger or on-account receipt cannot pay a bill", async () => {
  for (const r of [
    singleEntry("Other"),
    singleEntry("Cash", "On Account"),
    { ...singleEntry("Cash"), ledger: "Other" },
  ]) {
    const db = fake();
    db.state.payments = [];
    const result = await sync({ ...cfg, push: false }, db, [r], assert.fail);
    assert.ok(result.issues.length);
    assert.equal(db.state.payments.length, 0);
  }
});
test("preview includes receipt against the newly previewed sale", async () => {
  const db = fake(true);
  const result = await sync(
    { ...cfg, push: false, preview: true },
    db,
    [singleEntry("Cash"), remote(null, true)],
    assert.fail,
  );
  assert.equal(result.plans.length, 2);
  assert.equal(db.state.payments.length, 0);
});

import { paymentReport } from "./report.mjs";
import { otherVouchers } from "./tally.mjs";
const period = { from: "2026-12-04", to: "2026-12-28" };
function readEntry({
  date = "23-Dec-26",
  value = "1,23,450.5000",
  type = "receipt",
  kind = "AGST  REF",
  ref = "B1",
  sale = false,
} = {}) {
  return parse(
    wrap(`<VOUCHER><DATE TYPE="Date">${date}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><GUID>ref-${type}</GUID>
    <VOUCHERNUMBER>${sale ? "B1" : "R7"}</VOUCHERNUMBER>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>${sale ? "Sales" : "Cash"}</LEDGERNAME><AMOUNT>${sale ? "" : "-"}${value}</AMOUNT></ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Ram &amp; Co</LEDGERNAME><AMOUNT>${sale ? "-" : ""}${value}</AMOUNT>
    <BILLALLOCATIONS.LIST><NAME>${ref}</NAME><BILLTYPE>${kind}</BILLTYPE><AMOUNT>${sale ? "-" : ""}${value}</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>
    </VOUCHER>`),
  );
}
test("typed date, Indian grouping, empty header and padded decimals match only the allocated party", async () => {
  const bill = unpack(
    readEntry({ sale: true, type: "Sales", kind: "New Ref", date: "4-Dec-2026" }),
    period,
  )[0];
  const receipt = unpack(readEntry(), period)[0];
  assert.equal(bill.date, period.from);
  assert.equal(receipt.date, b.date);
  assert.equal(bill.amount, 123450.5);
  assert.equal(receipt.amount, 123450.5);
  const db = fake(true),
    allowed = new Map([["ram & co", { id: "customer" }]]);
  const preview = await sync(
    { ...cfg, preview: true, push: false },
    db,
    [receipt, bill],
    assert.fail,
    allowed,
  );
  assert.equal(preview.receipts[0].status, "ready");
  assert.equal(db.state.journal.length, 0);
  const write = db.inbound;
  db.inbound = async (...args) => {
    await write(...args);
    return "new";
  };
  for (const expected of ["imported", "matched"]) {
    const result = await sync({ ...cfg, push: false }, db, [receipt, bill], assert.fail, allowed);
    assert.equal(result.receipts[0].status, expected);
  }
  assert.equal(db.state.bills.length, 1);
  assert.equal(db.state.payments.length, 1);
  assert.equal(db.state.payments[0].bill_id, "new");
});
test("reject ambiguous dates, non-INR expressions, malformed grouping and sub-paise values", () => {
  for (const date of ["31-Feb-2026", "29-Dec-2026", "12/05/2026", "4-XXX-26"])
    assert.equal(unpack(readEntry({ date }), period)[0].valid, false);
  assert.equal(unpack(readEntry(), { from: "1926-01-01", to: "2026-12-28" })[0].valid, false);
  for (const value of ["1,23.00", "25.001", "USD 12.00", "12.3.4", "1e3", "0.000", "1234,567.89"])
    assert.equal(unpack(readEntry({ value }), period)[0].valid, false);
});
test("receipt detail survives 699 blocked sales, identifies blocked bill and does not write in preview", async () => {
  const db = fake(true);
  const base = unpack(readEntry({ sale: true, type: "Sales", kind: "On Account" }), period)[0];
  const sales = Array.from({ length: 699 }, (_, i) => ({
    ...base,
    number: "B" + (i + 1),
    ref: "B" + (i + 1),
    guid: "g" + i,
  }));
  const r = await sync(
    { ...cfg, preview: true, push: false },
    db,
    [...sales, singleEntry("Cash")],
    assert.fail,
  );
  assert.equal(r.issues.length, 700);
  const report = paymentReport(r.receipts, true);
  assert.equal(report.lines.length, 1);
  assert.match(report.lines[0], /Receipt R7.*Bill B1\nREVIEW.*blocked.*New Ref/);
  assert.match(report.summary, /Receipts read: 1.*Review: 1/);
  assert.doesNotMatch(report.summary, /B1|R7|Ram/);
  assert.equal(db.state.journal.length, 0);
  assert.equal(db.state.payments.length, 0);
});
test("Payment, custom voucher types and sales are searchable but never treated as customer receipts", () => {
  for (const type of ["Payment", "Bank Receipt", "Journal", "Sales"]) {
    const doc = readEntry({ type });
    assert.deepEqual(otherVouchers(doc, period), [{ type, number: "R7", date: b.date }]);
    assert.equal(unpack(doc, period).filter((x) => x.type === "Receipt").length, 0);
  }
  assert.deepEqual(otherVouchers(readEntry(), period), []);
});
test("receipt review distinguishes date cutoff, ledger mismatch, payment duplicates and missing debtors", async () => {
  const r = singleEntry("Cash");
  for (const [entry, expected, allow] of [
    [{ ...r, date: "2025-12-31" }, /before the sync/],
    [{ ...r, ledger: "Bank XYZ" }, /map ledger Bank XYZ/],
    [{ ...r, amount: 50 }, /duplicate/],
    [r, /Sundry Debtor/, new Map()],
    [{ ...r, ref: "B0" }, /bill B0 not found/],
  ]) {
    const db = fake(),
      res = await sync({ ...cfg, push: false }, db, [entry], assert.fail, allow);
    assert.match(res.receipts[0].reason, expected);
    assert.equal(db.state.payments.length, 1);
    assert.equal(db.state.journal.length, 0);
  }
});
test("even a matching bill number cannot override a conflicting Tally reference", async () => {
  const db = fake();
  const conflict = {
    ...remote(null, true),
    number: "different",
    ref: "B1",
    valid: false,
    reason: "reference mismatch",
  };
  const result = await sync(
    { ...cfg, push: false },
    db,
    [singleEntry("Cash"), conflict],
    assert.fail,
  );
  assert.match(result.receipts[0].reason, /does not identify/);
  assert.equal(db.state.journal.length, 0);
});

test("a unique separate New Ref links only to the verified Tally sale, including after a restart", async () => {
  const sale = unpack(
    readEntry({ type: "Sales", sale: true, kind: "New Ref", ref: "INV-9", date: "04-Dec-26" }),
    period,
  )[0];
  const receipt = unpack(readEntry({ ref: "INV-9" }), period)[0];
  const allowed = new Map([["ram & co", { id: "customer" }]]);
  const input = { ...cfg, push: false };
  const db = fake(true);
  const write = db.inbound;
  db.inbound = async (...args) => {
    await write(...args);
    return "new";
  };
  const preview = await sync(
    { ...input, preview: true },
    db,
    [sale, receipt],
    assert.fail,
    allowed,
  );
  assert.equal(preview.receipts[0].status, "ready");
  assert.equal(db.state.bills.length, 0);
  await sync(input, db, [sale], assert.fail, allowed);
  assert.equal(db.state.bills[0].bill_number, "B1");
  for (const state of ["imported", "matched"]) {
    const res = await sync(input, db, [receipt, sale], assert.fail, allowed);
    assert.equal(res.receipts[0].status, state);
  }
  assert.equal(db.state.payments.length, 1);
  assert.equal(db.state.payments[0].bill_id, "new");
  for (const conflict of ["manual", "two-way", "duplicate", "wrong ref", "unmapped"]) {
    const bad = fake(conflict !== "manual");
    bad.state.payments = [];
    const v = conflict === "duplicate" ? [sale, { ...sale, guid: "dup", number: "B2" }] : [sale];
    const r = conflict === "wrong ref" ? { ...receipt, ref: "B1" } : receipt;
    const result = await sync(
      { ...input, push: conflict === "two-way" },
      bad,
      [...v, r],
      assert.fail,
      conflict === "unmapped" ? undefined : allowed,
    );
    assert.equal(result.receipts[0].status, "review", conflict);
    assert.equal(bad.state.payments.length, 0);
  }
});

import { readVouchers } from "./tally.mjs";
import { diagnosis } from "./report.mjs";
test("typed empty tags do not hide LedgerEntries and Dr/Cr signs match the original credit", async () => {
  const doc = readEntry({ value: "350.00" });
  const v = doc.ENVELOPE.BODY.DATA.COLLECTION.VOUCHER;
  v.PARTYLEDGERNAME = { "@_TYPE": "String" };
  v["LEDGERENTRIES.LIST"] = v["ALLLEDGERENTRIES.LIST"];
  v["ALLLEDGERENTRIES.LIST"] = { "@_TYPE": "Object" };
  const [cash, party] = v["LEDGERENTRIES.LIST"];
  cash.AMOUNT = "350.00 Dr";
  cash.ISDEEMEDPOSITIVE = "Yes";
  party.AMOUNT = "350.00 Cr";
  party.ISDEEMEDPOSITIVE = "No";
  const receipt = unpack(doc, period)[0];
  assert.equal(receipt.valid, true);
  assert.equal(receipt.amount, 350);
  assert.equal(receipt.party, b.party);
  cash.ISDEEMEDPOSITIVE = "No";
  assert.equal(unpack(doc, period)[0].valid, false);
  cash.ISDEEMEDPOSITIVE = "Yes";
  party.AMOUNT = "-350.00 Cr";
  assert.equal(unpack(doc, period)[0].valid, false);
});
test("a header-only voucher retries the same company and period through the second ledger view", async () => {
  const detail = readEntry({ value: "15" });
  const header = structuredClone(detail);
  delete header.ENVELOPE.BODY.DATA.COLLECTION.VOUCHER["ALLLEDGERENTRIES.LIST"];
  const attempts = [];
  const input = { ...cfg, from: period.from };
  const send = async (c, query) => {
    attempts.push(query);
    return attempts.length === 1 ? header : detail;
  };
  const { rows } = await readVouchers(input, period.to, send);
  assert.equal(attempts.length, 2);
  for (const xml of attempts) {
    assert.match(xml, /Shop &amp; Sons/);
    assert.match(xml, /20261204/);
    assert.match(xml, /20261228/);
    assert.match(xml, /TALLYREQUEST>Export/);
  }
  assert.match(attempts[1], /LedgerEntries\.BillAllocations/);
  assert.doesNotMatch(attempts[1], /AllLedgerEntries/);
  assert.equal(rows[0].valid, true);
  const db = fake();
  db.state.payments = [];
  for (let i = 0; i < 2; i++) await sync({ ...input, push: false }, db, rows, assert.fail);
  assert.equal(db.state.payments.length, 1);
  assert.equal(db.state.payments[0].bill_id, b.id);
});
test("inconsistent or ambiguous secondary voucher data is held for review", async () => {
  const detail = readEntry(),
    header = structuredClone(detail);
  delete header.ENVELOPE.BODY.DATA.COLLECTION.VOUCHER["ALLLEDGERENTRIES.LIST"];
  for (const field of [
    "GUID",
    "DATE",
    "PARTYLEDGERNAME",
    "VOUCHERNUMBER",
    "duplicate",
    "offline",
  ]) {
    const second = structuredClone(detail),
      col = second.ENVELOPE.BODY.DATA.COLLECTION;
    if (field === "duplicate") col.VOUCHER = [col.VOUCHER, col.VOUCHER];
    else col.VOUCHER[field] = "changed";
    const res = await readVouchers(cfg, period.to, async (c, q) => {
      if (q.includes("KhataVouchers")) return header;
      if (field === "offline") throw Error("offline");
      return second;
    });
    assert.equal(res.rows[0].valid, false);
  }
  let reads = 0;
  await readVouchers(cfg, period.to, async () => {
    reads++;
    return readEntry({ kind: "On Account" });
  });
  assert.equal(reads, 1);
});
test("diagnosis counts all 699 sales without exposing customer or bill identifiers", async () => {
  const base = unpack(readEntry({ sale: true, type: "Sales", kind: "On Account" }), period)[0];
  const rows = Array.from({ length: 699 }, (_, i) => ({
    ...base,
    number: "INV" + i,
    guid: "id-" + i,
  }));
  const r = await sync({ ...cfg, preview: true, push: false }, fake(true), rows, assert.fail);
  const summary = diagnosis(r, { allowed: new Map(), issues: [] }, rows);
  assert.match(summary, /699 × Sales without one New Ref/);
  assert.match(summary, /No standard Receipt/);
  assert.doesNotMatch(summary, /INV|Ram/);
});

import { syncDebtors } from "./dues.mjs";
import { readDueSnapshot } from "../src/lib/tally-due.ts";
test("Tally due follows today’s closing balance even if the original bill predates the selected window", async () => {
  const saved = [];
  const db = {
    customerLinks: async () => [],
    importCustomers: async (rows) =>
      rows.map((row) => ({ guid: row.guid, id: "C-" + row.guid, action: "link" })),
    saveDues: async (detail) => saved.push(detail),
  };
  let raw = "-1,200.50";
  const read = async (config, query) => {
    assert.match(query, /ClosingBalance/);
    assert.match(query, /SVTODATE TYPE="Date">20261228/);
    assert.doesNotMatch(query, /SVFROMDATE/);
    return parse(
      wrap(`<LEDGER NAME="A"><GUID>L1</GUID><OPENINGBALANCE>-3000</OPENINGBALANCE><CLOSINGBALANCE TYPE="Amount">${raw}</CLOSINGBALANCE></LEDGER>
   <LEDGER NAME="B"><GUID>L2</GUID><CLOSINGBALANCE>50.50 Cr</CLOSINGBALANCE></LEDGER>
   <LEDGER NAME="C"><GUID>L3</GUID><CLOSINGBALANCE>0.00</CLOSINGBALANCE></LEDGER>
   <LEDGER NAME="D"><GUID>L4</GUID><CLOSINGBALANCE TYPE="Amount"/></LEDGER>
   <LEDGER NAME="E"><GUID>L5</GUID><CLOSINGBALANCE>2.501</CLOSINGBALANCE></LEDGER>`),
    );
  };
  const input = { ...cfg, from: "2026-12-27", push: false };
  const preview = await syncDebtors({ ...input, preview: true }, db, "2026-12-28", read);
  assert.equal(saved.length, 0);
  assert.match(preview.dues.summary, /1,200.50 due/);
  for (const [amount, expected] of [
    ["-1,200.50", 120050],
    ["700.50 Dr", 70050],
    ["700.50 Dr", 70050],
    ["0.00", 0],
    ["100.00", -10000],
  ]) {
    raw = amount;
    await syncDebtors(input, db, "2026-12-28", read);
    const parsed = readDueSnapshot(saved.at(-1), input.business);
    assert.equal(parsed.balances.get("C-L1"), expected);
    assert.equal(parsed.duePaise, Math.max(0, expected));
    assert.equal(parsed.creditPaise, 5050 + Math.max(0, -expected));
    assert.equal(parsed.balances.get("C-L3"), 0);
    assert.equal(parsed.balances.get("C-L4"), null);
    assert.equal(parsed.balances.get("C-L5"), null);
    assert.equal(parsed.unavailable, 2);
    assert(!saved.at(-1).includes("OPENINGBALANCE"));
  }
  assert.throws(() => readDueSnapshot(saved.at(-1), "wrong business"));
});
test("unmatched ledger and duplicate names cannot publish another customer's balance", async () => {
  let saved;
  const db = { customerLinks: async () => [], saveDues: async (d) => (saved = d) };
  const read = async () =>
    parse(
      wrap(
        '<LEDGER NAME="A"><GUID>1</GUID><CLOSINGBALANCE>-10</CLOSINGBALANCE></LEDGER><LEDGER NAME="a"><GUID>2</GUID><CLOSINGBALANCE>-50</CLOSINGBALANCE></LEDGER>',
      ),
    );
  const result = await syncDebtors(cfg, db, "2026-12-28", read);
  assert.equal(result.allowed.size, 0);
  assert.equal(saved, undefined);
  assert.match(result.dues.title, /previous web results kept/);
  assert.equal(result.dues.coverage, "0 of 2 debtor balances available");
  assert.match(result.dues.summary, /No verified/);
});
test("a failed snapshot write is visible and keeps verified ledger mappings for the voucher importer", async () => {
  const input = () =>
    parse(debtorXml.replace("</LEDGER>", "<CLOSINGBALANCE>-15.50</CLOSINGBALANCE></LEDGER>"));
  const db = {
    customerLinks: async () => [],
    importCustomers: async () => [{ guid: "abc", id: "real", action: "link" }],
    saveDues: async () => {
      throw Error("timeout");
    },
  };
  const result = await syncDebtors(cfg, db, "2026-12-28", input);
  assert.equal(result.allowed.get("ram & co").id, "real");
  assert.match(result.dues.title, /not saved/);
  assert.match(result.issues.join(" "), /Could not save/);
});

import { booksDate, readPaid, receiptHistory } from "./paid.mjs";
import { paidFor } from "../src/lib/tally-due.ts";
const payWindow = { from: "2025-04-01", to: "2026-12-28", limited: false };
const people = new Map([
  ["ram & co", { id: "A" }],
  ["sita", { id: "B" }],
]);
const sources = new Set(["cash", "bank"]);
const leg = (LEDGERNAME, AMOUNT) => ({ LEDGERNAME, AMOUNT });
function oldReceipt(guid, amount, fields = {}) {
  return {
    GUID: guid,
    VOUCHERTYPENAME: "Receipt",
    VOUCHERNUMBER: "R" + guid,
    DATE: "20250506",
    "ALLLEDGERENTRIES.LIST": [leg("Cash", String(-amount)), leg("Ram & Co", String(amount))],
    ...fields,
  };
}
test("history starts at company books, counts On Account, split allocations and bank receipts exactly once", async () => {
  assert.equal(booksDate({ BOOKSFROM: "1-Apr-25" }, payWindow.to), payWindow.from);
  const split = oldReceipt("1", 500);
  split["ALLLEDGERENTRIES.LIST"][1]["BILLALLOCATIONS.LIST"] = [
    { BILLTYPE: "Agst Ref", AMOUNT: "300" },
    { BILLTYPE: "Agst Ref", AMOUNT: "200" },
  ];
  const onAccount = oldReceipt("2", 400);
  onAccount["ALLLEDGERENTRIES.LIST"][1]["BILLALLOCATIONS.LIST"] = [
    { BILLTYPE: "On Account", AMOUNT: "400" },
  ];
  const multi = oldReceipt("3", 800, {
    VOUCHERTYPENAME: "UPI receipt",
    KHATARECEIPT: "Yes",
    "ALLLEDGERENTRIES.LIST": [
      leg("Bank", "-800"),
      leg("Sita", "500"),
      leg("Ram & Co", "200"),
      leg("Ram & Co", "100"),
    ],
  });
  const result = receiptHistory(
    [split, structuredClone(split), onAccount, multi],
    people,
    sources,
    payWindow,
  );
  assert.equal(result.held, 0);
  assert.equal(result.rows.length, 4);
  assert.equal(
    result.rows.filter((r) => r[0] === "A").reduce((n, r) => n + r[3], 0),
    120000,
  );
  assert.equal(result.rows.find((r) => r[0] === "B")[3], 50000);
});
test("payments out, reversals, cancelled vouchers and invalid or conflicting allocations cannot inflate paid", () => {
  const ignored = [
    { VOUCHERTYPENAME: "Payment" },
    { VOUCHERTYPENAME: "Sales" },
    { VOUCHERTYPENAME: "Journal" },
    { DATE: "20250401", ISDELETED: "Yes" },
    { ISCANCELLED: "Yes" },
    { ISOPTIONAL: "Yes" },
    { DATE: "20250331" },
    { DATE: "20261229" },
  ];
  const input = ignored.map((fields, i) => oldReceipt("ignored" + i, 900, fields));
  input.push(
    oldReceipt("x", 500),
    oldReceipt("x", 700),
    oldReceipt("", 200),
    oldReceipt("m", 20, { "ALLLEDGERENTRIES.LIST": [leg("Cash", "-10"), leg("Ram & Co", "12")] }),
    oldReceipt("cr", 20, {
      "ALLLEDGERENTRIES.LIST": [leg("Discount", "-20"), leg("Ram & Co", "20")],
    }),
    oldReceipt("d", 20, { PARTYLEDGERNAME: "Other" }),
  );
  const h = receiptHistory(input, people, sources, payWindow);
  assert.deepEqual(h.rows, []);
  assert.equal(h.held, 5);
});
test("history reads only the intended company, resolves bank subgroups and scopes fallback periods", async () => {
  const before = oldReceipt("1", 300, {
    "ALLLEDGERENTRIES.LIST": [leg("HDFC UPI", "-300.50"), leg("Ram & Co", "300.50")],
  });
  const read = async (c, xml) => {
    assert.match(xml, /<TALLYREQUEST>Export/);
    if (xml.includes("KhataCompanies"))
      return parse(
        wrap('<COMPANY NAME="Shop &amp; Sons"><BOOKSFROM>20250401</BOOKSFROM></COMPANY>'),
      );
    assert.match(xml, /Shop &amp; Sons/);
    if (xml.includes("KhataGroupBank")) return parse(wrap('<LEDGER NAME="HDFC UPI"/>'));
    assert.match(xml, /20250401/);
    return {
      ENVELOPE: { HEADER: { STATUS: "1" }, BODY: { DATA: { COLLECTION: { VOUCHER: before } } } },
    };
  };
  const result = await readPaid({ ...cfg, from: "2026-12-27" }, people, payWindow.to, read);
  assert.equal(result.limited, false);
  assert.equal(result.from, "2025-04-01");
  assert.equal(result.rows[0][3], 30050);
  const filtered = await readPaid({ ...cfg, booksFrom: null }, people, payWindow.to, async () =>
    parse(wrap("")),
  );
  assert.equal(filtered.limited, true);
  assert.equal(filtered.from, cfg.from);
});
test("older payment history and current due are replaced together and never posted or added together", async () => {
  let last;
  const db = {
    customerLinks: async () => [],
    importCustomers: async () => [{ guid: "abc", id: "A", action: "link" }],
    saveDues: async (detail) => {
      last = detail;
    },
  };
  let paid = 500,
    due = 700;
  const send = async (c, xml) => {
    if (xml.includes("KhataDebtors"))
      return parse(
        debtorXml.replace("</LEDGER>", "<CLOSINGBALANCE>-" + due + "</CLOSINGBALANCE></LEDGER>"),
      );
    if (paid === null) throw Error("offline");
    return {
      ENVELOPE: {
        HEADER: { STATUS: "1" },
        BODY: { DATA: { COLLECTION: { VOUCHER: [oldReceipt("one", paid)] } } },
      },
    };
  };
  for (const pair of [
    [500, 700],
    [500, 700],
    [900, 300],
    [1200, 0],
    [null, 0],
  ]) {
    [paid, due] = pair;
    await syncDebtors({ ...cfg, booksFrom: payWindow.from }, db, payWindow.to, send);
    const snap = readDueSnapshot(last, cfg.business);
    assert.equal(snap.balances.get("A"), due * 100);
    assert.equal(paidFor(snap, "A"), paid === null ? null : paid * 100);
    if (paid !== null) assert.equal(snap.history.customers.get("A").receipts.length, 1);
  }
});
test("empty receipt exports are checked, wrong collections never confirm a zero", async () => {
  const settings = { ...cfg, booksFrom: payWindow.from };
  await assert.rejects(
    readPaid(settings, people, payWindow.to, async () => parse(debtorXml)),
    /Unexpected Tally collection/,
  );
  const history = await readPaid(settings, people, payWindow.to, async (_c, xml) => {
    if (xml.includes("KhataPaidHistory")) return parse(wrap(""));
    assert.match(xml, /KhataVouchers/);
    return parse(
      wrap(`<VOUCHER VCHTYPE="Receipt"><DATE>20250507</DATE><GUID>rcpt</GUID>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-250</AMOUNT></ALLLEDGERENTRIES.LIST>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>Ram &amp; Co</LEDGERNAME><AMOUNT>250</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>`),
    );
  });
  assert.deepEqual(history.rows, [["A", "2025-05-07", "", 25000]]);
});
test("alternate ledger lines must match the original receipt identity", async () => {
  const original = oldReceipt("1", 24);
  delete original["ALLLEDGERENTRIES.LIST"];
  for (const same of [true, false]) {
    const details = {
      ...original,
      VOUCHERNUMBER: same ? "R1" : "other",
      "LEDGERENTRIES.LIST": [leg("Cash", "-24"), leg("Ram & Co", "24")],
    };
    const read = async (_c, xml) => ({
      ENVELOPE: {
        HEADER: { STATUS: "1" },
        BODY: {
          DATA: {
            COLLECTION: { VOUCHER: xml.includes("AllLedgerEntries") ? original : details },
          },
        },
      },
    });
    const h = await readPaid({ ...cfg, booksFrom: payWindow.from }, people, payWindow.to, read);
    assert.equal(h.held, same ? 0 : 1);
    assert.equal(h.rows.length, same ? 1 : 0);
  }
});
test("unverified receipt amounts are flagged instead of displaying zero in preview", async () => {
  const db = {
    customerLinks: async () => [],
    importCustomers: async () => [{ guid: "abc", id: "A", action: "link" }],
  };
  const read = async (_c, xml) =>
    xml.includes("KhataDebtors")
      ? parse(debtorXml)
      : {
          ENVELOPE: {
            HEADER: { STATUS: "1" },
            BODY: {
              DATA: {
                COLLECTION: { VOUCHER: oldReceipt("", 500) },
              },
            },
          },
        };
  const result = await syncDebtors(
    { ...cfg, booksFrom: payWindow.from, preview: true },
    db,
    payWindow.to,
    read,
  );
  assert.match(result.dues.paid, /Paid unverified/);
  assert.equal(result.dues.lines[0].paid, "Paid unavailable");
});

import { cloudFetch } from "./store.mjs";

test("a blank debtor export and an unreadable response cannot erase balances, real zeros still settle", async () => {
  const writes = [];
  const db = {
    customerLinks: async () => [],
    importCustomers: async () => [{ guid: "abc", id: "A", action: "link" }],
    saveDues: async (s) => writes.push(readDueSnapshot(s, cfg.business)),
  };
  for (const value of ["-227.50", null, "bad-data", "0"]) {
    const r = await syncDebtors(
      { ...cfg, booksFrom: payWindow.from },
      db,
      payWindow.to,
      async (_cfg, xml) => {
        if (!xml.includes("KhataDebtors")) return parse(wrap(""));
        return parse(
          value === null
            ? wrap("")
            : debtorXml.replace(
                "</LEDGER>",
                "<CLOSINGBALANCE>" + value + "</CLOSINGBALANCE></LEDGER>",
              ),
        );
      },
    );
    if (value === null || value === "bad-data") {
      assert.match(r.dues.title, /previous web results kept/);
      assert.equal(writes.length, 1);
    }
  }
  assert.deepEqual(
    writes.map((s) => s.balances.get("A")),
    [22750, 0],
  );
});

test("a stalled cloud response can be cancelled after headers without retrying a write", async () => {
  let calls = 0;
  const server = createServer((_req, res) => {
    calls++;
    res.writeHead(200);
    res.write("unfinished");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = "http://127.0.0.1:" + server.address().port;
    const response = await cloudFetch(url, { method: "POST" }, 500);
    await assert.rejects(response.text(), /abort|timeout/i);
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(cloudFetch(url, { signal: abort.signal }), /abort/i);
    assert.equal(calls, 1);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test("a lost acknowledgement after saving an incoming payment reconciles without posting twice", async () => {
  const db = fake(true);
  const original = db.inbound;
  let attempts = 0;
  db.inbound = async (...args) => {
    await original(...args);
    if (args[0].type === "Receipt") {
      attempts++;
      throw Error("network lost after save");
    }
    return "new";
  };
  const input = [remote(undefined, true), remote(p, true)];
  for (let i = 0; i < 4; i++)
    await sync({ ...cfg, push: false }, db, input, async () => assert.fail());
  assert.equal(attempts, 1);
  assert.equal(db.state.payments.length, 1);
  assert.equal(db.state.journal.find((j) => j.doc_key.includes("Receipt")).state, "done");
});

test("699 eligible incoming sales drain in batches without duplicates on repeated checks", async () => {
  const db = fake(true);
  const base = remote(undefined, true);
  const sales = Array.from({ length: 699 }, (_, i) => ({
    ...base,
    number: "B" + i,
    ref: "B" + i,
    guid: "sale" + i,
  }));
  const input = { ...cfg, push: false };
  const run = () => sync(input, db, sales, async () => assert.fail());
  const first = await run();
  assert.equal(first.done.length, 25);
  assert.equal(first.plans.length, 674);
  for (let i = 1; i < 28; i++) await run();
  assert.equal((await run()).done.length, 0);
  assert.equal(db.state.bills.length, 699);
  assert.equal(new Set(db.state.bills.map((row) => row.request_key)).size, 699);
});

function batchReceipt(i) {
  const v = oldReceipt("payment-" + i, i === 0 ? 30000 : 100, {
    DATE: "20261226",
    PARTYLEDGERNAME: "Cash",
    VOUCHERNUMBER: String(4358 + i),
  });
  const credit = v["ALLLEDGERENTRIES.LIST"][1];
  switch (i % 4) {
    case 1:
      credit["BILLALLOCATIONS.LIST"] = [{ BILLTYPE: "On Account", AMOUNT: "100" }];
      break;
    case 2:
      credit["BILLALLOCATIONS.LIST"] = [{ BILLTYPE: "Advance", NAME: "Advance", AMOUNT: "100" }];
      break;
    case 3:
      credit["BILLALLOCATIONS.LIST"] = [
        { BILLTYPE: "Agst Ref", NAME: "B1", AMOUNT: "40" },
        { BILLTYPE: "Agst Ref", NAME: "B2", AMOUNT: "60" },
      ];
      break;
  }
  return v;
}
const voucherDoc = (VOUCHER) => ({
  ENVELOPE: { HEADER: { STATUS: "1" }, BODY: { DATA: { COLLECTION: { VOUCHER } } } },
});
async function checkBatch(raw, saveDues, { preview = false, second = raw, prior = [] } = {}) {
  const settings = { ...cfg, booksFrom: payWindow.from, preview, push: false };
  const db = fake(true);
  db.state.journal.push(...prior);
  db.customerLinks = async () => [];
  db.importCustomers = async () => [{ guid: "abc", id: "customer", action: "link" }];
  db.saveDues = saveDues;
  db.reserve = db.inbound = assert.fail;
  const ledgers = await syncDebtors(settings, db, payWindow.to, async (_, xml) => {
    assert.match(xml, /<TALLYREQUEST>Export<\/TALLYREQUEST>/i);
    return xml.includes("KhataDebtors")
      ? parse(debtorXml.replace("</LEDGER>", "<CLOSINGBALANCE>22447 Dr</CLOSINGBALANCE></LEDGER>"))
      : voucherDoc(raw);
  });
  const result = await sync(
    settings,
    db,
    unpack(voucherDoc(second), payWindow),
    assert.fail,
    ledgers.allowed,
    ledgers.receiptIndex,
  );
  assert.deepEqual(db.state.journal, prior);
  assert.equal(db.state.bills.length + db.state.payments.length, 0);
  return { result, ledgers, report: paymentReport(result.receipts, preview, true) };
}
test("372 receipts including cash 4358 sync to customer history in preview, on replay and after restart without adjusting bills", async () => {
  const raw = Array.from({ length: 372 }, (_, i) => batchReceipt(i));
  let last;
  for (const preview of [true, false, false]) {
    const { report, result, ledgers } = await checkBatch(
      raw,
      preview
        ? assert.fail
        : (s) => {
            last = s;
          },
      { preview },
    );
    assert.deepEqual(ledgers.issues, []);
    assert.deepEqual(result.issues, []);
    assert.match(
      report.summary,
      /Receipts read: 372.*History (ready|saved): 372.*History only: 372.*Review: 0/,
    );
    assert.match(
      report.lines.find((s) => s.includes("4358")),
      /No bill reference.*Ram & Co.*30,000.00/,
    );
    assert.doesNotMatch(report.summary, /4358|Ram|30,000/);
    assert.doesNotMatch(paymentReport(result.receipts, preview).lines.join(" "), /Ram|30,000/);
    if (preview) continue;
    const snap = readDueSnapshot(last, cfg.business, true);
    assert.equal(snap.history.paid, 6710000);
    assert.equal(snap.history.customers.get("customer").receipts.length, 372);
    assert.equal(snap.duePaise, 2244700);
  }
});
test("same GUID corrections replace history, cancelled receipts drop out, duplicates never add a second credit", async () => {
  let snap;
  const save = (s) => {
    snap = readDueSnapshot(s, cfg.business, true);
  };
  const v = batchReceipt(0);
  const edited = { ...v, "ALLLEDGERENTRIES.LIST": [leg("Cash", "-10"), leg("Ram & Co", "10")] };
  await checkBatch([v, { ...v, GUID: "PAYMENT-0" }], save);
  assert.equal(snap.history.paid, 3000000);
  await checkBatch([v, edited], save);
  assert.equal(snap.history.held, 1);
  assert.equal(snap.history.paid, 0);
  await checkBatch([edited], save);
  assert.equal(snap.history.paid, 1000);
  await checkBatch([{ ...edited, ISCANCELLED: "Yes" }], save);
  assert.equal(snap.history.paid, 0);
  assert.equal(snap.duePaise, 2244700);
});
test("failed publication, changed credits across reads and previously posted bills never get a clean history-only status", async () => {
  const v = batchReceipt(0);
  const failed = await checkBatch([v], () => {
    throw Error("network");
  });
  assert.match(failed.report.summary, /History saved: 0.*Review: 1/);
  const changed = await checkBatch([v], () => {}, {
    second: [{ ...v, "ALLLEDGERENTRIES.LIST": [leg("Cash", "-1"), leg("Ram & Co", "1")] }],
  });
  assert.match(changed.report.lines[0], /differs between Tally reads/);
  const prior = await checkBatch([v], () => {}, {
    prior: [{ doc_key: "in:Receipt:payment-0", state: "done" }],
  });
  assert.match(prior.report.summary, /History saved: 1.*History only: 0.*Review: 1/);
});

import { storeFor } from "./store.mjs";
test("Cash in Account and debtor in Particulars are parsed without inventing a bill, even from the alternate view", async () => {
  const v = batchReceipt(0);
  const header = { ...v };
  delete header["ALLLEDGERENTRIES.LIST"];
  const detail = { ...header, "LEDGERENTRIES.LIST": v["ALLLEDGERENTRIES.LIST"] };
  for (const first of [header, v]) {
    const { rows } = await readVouchers(cfg, period.to, async (_cfg, q) =>
      voucherDoc([q.includes("KhataVouchers") ? first : detail]),
    );
    const [r] = rows;
    assert.equal(r.party, "Ram & Co");
    assert.equal(r.ledger, "Cash");
    assert.equal(r.amount, 30000);
    assert.equal(r.ref, undefined);
    assert.equal(r.historyReason, "No bill reference");
    assert.equal(r.valid, false);
    const store = storeFor({ rpc: assert.fail }, cfg);
    for (const bill of [null, b.id])
      await assert.rejects(store.inbound(r, "customer", bill, "request"), /unallocated receipt/);
  }
  const { rows } = await readVouchers(cfg, period.to, async (_cfg, q) =>
    voucherDoc([q.includes("KhataVouchers") ? header : { ...detail, VOUCHERNUMBER: "different" }]),
  );
  assert.equal(rows[0].missingLines, true);
});
test("the database adapter only posts a verified allocated payment when a bill ID is present", async () => {
  const calls = [];
  const db = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      return { error: null };
    },
  };
  const r = singleEntry("Cash");
  await assert.rejects(storeFor(db, cfg).inbound(r, "customer", null, "request"), /unallocated/);
  await assert.rejects(
    storeFor(db, { ...cfg, preview: true }).inbound(r, "customer", b.id, "request"),
    /unallocated/,
  );
  await storeFor(db, cfg).inbound(r, "customer", b.id, "request");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "record_payment");
  assert.equal(calls[0][1].p_bill_id, b.id);
});
