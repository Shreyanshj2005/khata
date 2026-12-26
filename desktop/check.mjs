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
