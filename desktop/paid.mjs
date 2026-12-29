import {
  collection as voucherQuery,
  receiptFingerprint,
  moneyPaise,
  post,
  voucherDate,
  voucherType,
} from "./tally.mjs";
const norm = (x) => (typeof x === "string" ? x.trim().toLowerCase() : "");
const list = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const yes = (value) => /^(yes|true|1)$/i.test(value);
const dateOK = (d) =>
  /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d;
function collection(name, fields, company = "", dates = "", formula = "") {
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${name}</ID></HEADER><BODY><DESC><STATICVARIABLES>${company ? "<SVCURRENTCOMPANY>" + esc(company) + "</SVCURRENTCOMPANY>" : ""}<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${dates}</STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="${name}" ISMODIFY="No">${fields}</COLLECTION>${formula}</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
export const companyRequest = collection(
  "KhataCompanies",
  "<TYPE>Company</TYPE><FETCH>Name,GUID,BooksFrom,StartingFrom</FETCH>",
);
export function booksDate(company, to) {
  // Tally may return a two-digit year. Accept it only in a bounded date window.
  const from = Number(to.slice(0, 4)) - 99 + "-01-01";
  return (
    [company.BOOKSFROM, company.STARTINGFROM]
      .map((raw) => voucherDate(raw, { from, to }))
      .find((d) => dateOK(d) && d <= to) ?? null
  );
}
function items(doc, tag) {
  const col = doc?.ENVELOPE?.BODY?.DATA?.COLLECTION;
  if (doc?.ENVELOPE?.HEADER?.STATUS !== "1" || col == null || doc.ENVELOPE.BODY.DATA.LINEERROR)
    throw Error("No verified Tally collection");
  if (
    col !== "" &&
    (typeof col !== "object" ||
      Array.isArray(col) ||
      (col[tag] == null && Object.keys(col).some((key) => !key.startsWith("@_"))))
  )
    throw Error("Unexpected Tally collection");
  return list(col[tag]);
}
export function historyRequest(cfg, from, to, ledger = "AllLedgerEntries") {
  if (!dateOK(from) || !dateOK(to) || from > to) throw Error("Invalid history dates");
  const dates =
    '<SVFROMDATE TYPE="Date">' +
    from.replaceAll("-", "") +
    '</SVFROMDATE><SVTODATE TYPE="Date">' +
    to.replaceAll("-", "") +
    "</SVTODATE>";
  return collection(
    "KhataPaidHistory",
    `<TYPE>Voucher</TYPE><FETCH>GUID,Date,VoucherNumber,VoucherTypeName,PartyLedgerName,IsCancelled,IsOptional,IsDeleted,${ledger}.LedgerName,${ledger}.Amount,${ledger}.IsDeemedPositive</FETCH><COMPUTE>KhataReceipt : $$IsReceipt:$VoucherTypeName</COMPUTE><FILTER>KhataReceiptOnly</FILTER>`,
    cfg.company,
    dates,
    '<SYSTEM TYPE="Formulae" NAME="KhataReceiptOnly">$$IsReceipt:$VoucherTypeName</SYSTEM>',
  );
}
function ledgerLines(v) {
  for (const tag of ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"]) {
    const rows = list(v[tag]).filter((x) => x && (x.LEDGERNAME || x.AMOUNT != null));
    if (rows.length)
      return rows.map((x) => ({
        name: norm(x.LEDGERNAME),
        amount: moneyPaise(x.AMOUNT),
        debit: x.ISDEEMEDPOSITIVE,
      }));
  }
  return [];
}
const isReceipt = (v) => voucherType(v) === "Receipt" || yes(v.KHATARECEIPT);
const inactive = (v) =>
  [v.ISCANCELLED, v.ISOPTIONAL, v.ISDELETED].some(yes) || norm(v["@_ACTION"]) === "delete";
// Read-only customer statement. No call to reserve(), record_payment() or a
// bill allocator. One GUID can have many bill allocations or party credits.
export function receiptHistory(vouchers, allowed, cashBank, period, onVerified) {
  const seen = new Set(),
    conflicts = new Set();
  const grouped = new Map();
  let held = 0;
  const rows = [];
  for (const v of vouchers.filter(isReceipt)) {
    const key = norm(v.GUID);
    if (!key) {
      if (!inactive(v)) held++;
      continue;
    }
    if (seen.has(key)) {
      if (
        JSON.stringify({ ...v, GUID: key }) !== JSON.stringify({ ...grouped.get(key), GUID: key })
      )
        conflicts.add(key);
      continue;
    }
    seen.add(key);
    grouped.set(key, v);
  }
  for (const [key, v] of grouped) {
    if (conflicts.has(key)) {
      held++;
      continue;
    }
    if (inactive(v)) continue;
    const date = voucherDate(v.DATE, period);
    if (!dateOK(date)) {
      held++;
      continue;
    }
    if (date < period.from || date > period.to) continue;
    const lines = ledgerLines(v);
    const credits = lines.filter((l) => l.amount > 0);
    const debits = lines.filter((l) => l.amount < 0);
    if (
      !credits.some((l) => allowed.has(l.name)) &&
      lines.every((l) => l.name && Number.isSafeInteger(l.amount)) &&
      !allowed.has(norm(v.PARTYLEDGERNAME)) &&
      credits.length
    ) {
      // Interest and non-customer receipts are outside the customer statement.
      continue;
    }
    const debitTotal = debits.reduce((s, l) => s - l.amount, 0);
    const creditTotal = credits.reduce((s, l) => s + l.amount, 0);
    const header = norm(v.PARTYLEDGERNAME);
    if (
      !credits.length ||
      !debits.length ||
      !Number.isSafeInteger(debitTotal) ||
      debitTotal !== creditTotal ||
      lines.some(
        (l) =>
          !l.name ||
          !Number.isSafeInteger(l.amount) ||
          !l.amount ||
          (/^(yes|no|true|false|0|1)$/i.test(l.debit) && yes(l.debit) !== l.amount < 0),
      ) ||
      (header && !lines.some((l) => l.name === header)) ||
      debits.some((l) => !cashBank.has(l.name) || allowed.has(l.name)) ||
      credits.some((l) => !allowed.has(l.name) || cashBank.has(l.name))
    ) {
      held++;
      continue;
    }
    const perCustomer = new Map();
    for (const l of credits) {
      const id = allowed.get(l.name).id;
      perCustomer.set(id, (perCustomer.get(id) || 0) + l.amount);
    }
    const number = typeof v.VOUCHERNUMBER === "string" ? v.VOUCHERNUMBER.trim() : "";
    onVerified?.(key, { date, number, fingerprint: receiptFingerprint(v), credits: perCustomer });
    for (const [id, paise] of perCustomer) rows.push([id, date, number.slice(0, 160), paise, key]);
  }
  rows.sort((a, b) => b[1].localeCompare(a[1]) || b[2].localeCompare(a[2]));
  // Keep four-field rows readable by already deployed dashboards.
  return {
    from: period.from,
    limited: period.limited,
    held,
    guids: rows.map((r) => r[4]),
    rows: rows.map((r) => r.slice(0, 4)),
  };
}
export async function readPaid(cfg, allowed, to, send = post, onVerified) {
  let start = cfg.booksFrom;
  if (start === undefined) {
    try {
      const companies = items(await send(cfg, companyRequest), "COMPANY").filter(
        (c) => (c["@_NAME"] || c.NAME) === cfg.company && (!cfg.guid || cfg.guid === c.GUID),
      );
      if (companies.length === 1) start = booksDate(companies[0], to);
    } catch {
      /* The selected window is still usable and explicitly labelled. */
    }
  }
  const period = { from: start || cfg.from, to, limited: !start };
  // Prefer a narrow Receipt export. Confirm an empty or unsupported filtered
  // export against the normal voucher collection rather than showing a false zero.
  let raw;
  try {
    raw = items(await send(cfg, historyRequest(cfg, period.from, to)), "VOUCHER");
  } catch {
    raw = null;
  }
  if (!raw?.some(isReceipt)) {
    const fallback = items(
      await send(cfg, voucherQuery({ ...cfg, from: period.from }, to)),
      "VOUCHER",
    );
    raw = fallback.filter(isReceipt);
  }
  const isIncomplete = (v) => isReceipt(v) && !inactive(v) && !ledgerLines(v).length;
  if (raw.some(isIncomplete)) {
    try {
      const next = items(
        await send(cfg, historyRequest(cfg, period.from, to, "LedgerEntries")),
        "VOUCHER",
      );
      const index = new Map();
      for (const v of next.filter(isReceipt)) {
        const k = norm(v.GUID);
        index.set(k, index.has(k) ? null : v);
      }
      raw = raw.map((v) => {
        const other = index.get(norm(v.GUID));
        return isIncomplete(v) &&
          v.GUID &&
          other &&
          !inactive(other) &&
          v.DATE === other.DATE &&
          v.VOUCHERNUMBER === other.VOUCHERNUMBER &&
          voucherType(v) === voucherType(other) &&
          norm(v.PARTYLEDGERNAME) === norm(other.PARTYLEDGERNAME)
          ? other
          : v;
      });
    } catch {
      /* Unreadable vouchers stay out of the verified total. */
    }
  }
  const receipts = raw.filter((v) => isReceipt(v) && !inactive(v));
  const cashBank = new Set([norm(cfg.cash), norm(cfg.bank)].filter(Boolean));
  const missing = new Set(
    receipts
      .flatMap(ledgerLines)
      .filter((l) => l.amount < 0 && !cashBank.has(l.name))
      .map((l) => l.name),
  );
  for (const group of ["GroupBank", "GroupCash", "GroupBankOD"]) {
    if (!missing.size) break;
    const query = collection(
      "Khata" + group,
      `<TYPE>Ledger</TYPE><CHILDOF>$$${group}</CHILDOF><BELONGSTO>Yes</BELONGSTO><FETCH>Name</FETCH>`,
      cfg.company,
    );
    try {
      for (const l of items(await send(cfg, query), "LEDGER")) {
        const name = norm(l["@_NAME"] || l.NAME);
        if (missing.delete(name)) cashBank.add(name);
      }
    } catch {
      /* A missing cash/bank classification must not turn into money. */
    }
  }
  return receiptHistory(raw, allowed, cashBank, period, onVerified);
}
