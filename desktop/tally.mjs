import { XMLParser, XMLValidator } from "fast-xml-parser";
import { tallyXml } from "../src/lib/tally.ts";
const escape = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const array = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false, trimValues: true });
export function parse(raw) {
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw Error("Unexpected Tally XML declaration");
  raw = raw.replace(/&#0*4;/g, "").trim();
  if (XMLValidator.validate(raw) !== true) throw Error("Invalid Tally XML response");
  return JSON.parse(JSON.stringify(parser.parse(raw)), (k, v) =>
    v &&
    typeof v === "object" &&
    "#text" in v &&
    Object.keys(v).every((x) => x.startsWith("@_") || x === "#text")
      ? v["#text"]
      : v,
  );
}
export function collection(cfg, to) {
  const date = (s) => s.replaceAll("-", "");
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>KhataVouchers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${escape(cfg.company)}</SVCURRENTCOMPANY><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVFROMDATE TYPE="Date">${date(cfg.from)}</SVFROMDATE><SVTODATE TYPE="Date">${date(to)}</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="KhataVouchers" ISMODIFY="No"><TYPE>Voucher</TYPE><FETCH>GUID,Date,VoucherNumber,VoucherTypeName,PartyLedgerName,Narration,IsCancelled,IsOptional,IsDeleted,AllLedgerEntries.*,AllLedgerEntries.BillAllocations.*</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
export async function post(cfg, body) {
  const res = await fetch("http://127.0.0.1:" + cfg.port + "/", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "text/xml; charset=utf-8" },
    body,
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw Error("Tally HTTP " + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return parse(
    new TextDecoder(bytes[0] === 255 || bytes[1] === 0 ? "utf-16le" : "utf-8", {
      fatal: true,
    }).decode(bytes),
  );
}
// Accept only unambiguous INR decimal amounts, including grouped digits.
// Reject any non-zero fraction of a paisa or currency conversion expression.
export function moneyPaise(raw) {
  let value = String(raw ?? "").trim();
  // A formatted unsigned amount may have an explicit debit/credit suffix.
  const marked = /^([\d,.]+)\s+(Dr|Cr)\.?$/i.exec(value);
  if (marked) value = (/^dr$/i.test(marked[2]) ? "-" : "") + marked[1];
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2}0*)?$/.test(value))
    return NaN;
  const clean = value.replaceAll(",", "");
  const [whole, fraction = ""] = clean.split(".");
  const paise = Number(whole + fraction.padEnd(2, "0").slice(0, 2));
  return Number.isSafeInteger(paise) && Math.abs(paise) < 2 ** 52 ? paise : NaN;
}
function money(raw) {
  return moneyPaise(raw) / 100;
}
export function voucherDate(raw, period) {
  const value = String(raw ?? "");
  const match = /^(\d{1,2})-([a-z]{3})-(\d{4}|\d{2})$/i.exec(value);
  if (!match) return value.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
  const month =
    "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(match[2].toLowerCase()) +
    1;
  const suffix = "-" + String(month).padStart(2, "0") + "-" + match[1].padStart(2, "0");
  if (match[3].length === 4) return match[3] + suffix;
  // Resolve two digits only when the requested window identifies a unique century.
  if (!period?.from || !period?.to) return value;
  const first = Number(period.from.slice(0, 2)) * 100 + Number(match[3]);
  const year = first + suffix < period.from ? first + 100 : first;
  if (year + suffix > period.to || year + 100 + suffix <= period.to) return value;
  return year + suffix;
}
const blank = (v) =>
  v == null ||
  v === "" ||
  (typeof v === "object" && !Array.isArray(v) && Object.keys(v).every((k) => k.startsWith("@_")));
const nameKey = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");
const entries = (v, k) => array(v[k + ".LIST"]).filter((x) => !blank(x));
// Compare the two independent exports by actual signed ledger movements.
// Bill allocations may be absent from the receipt history export.
export function receiptFingerprint(v) {
  const all = entries(v, "ALLLEDGERENTRIES");
  const lines = all.length ? all : entries(v, "LEDGERENTRIES");
  return JSON.stringify([
    nameKey(v.PARTYLEDGERNAME),
    lines
      .map((l) =>
        JSON.stringify([
          nameKey(l.LEDGERNAME),
          moneyPaise(l.AMOUNT),
          // A sparse export may omit the flag. Never ignore a contradictory one.
          /^(yes|no|true|false|0|1)$/i.test(l.ISDEEMEDPOSITIVE) &&
            /^(yes|true|1)$/i.test(l.ISDEEMEDPOSITIVE) !== moneyPaise(l.AMOUNT) < 0,
        ]),
      )
      .sort(),
  ]);
}
function historyReason(lines) {
  const credits = lines.filter((l) => moneyPaise(l.AMOUNT) > 0);
  const allocations = credits.flatMap((l) => entries(l, "BILLALLOCATIONS"));
  if (!allocations.length) return "No bill reference";
  if (allocations.length > 1 || credits.length > 1) return "Multiple allocations or credits";
  const kind = nameKey(allocations[0].BILLTYPE).replace(/\s+/g, " ");
  if (!kind && blank(allocations[0].NAME)) return "No bill reference";
  if (kind === "on account") return "On Account";
  if (kind === "advance") return "Advance";
  if (kind === "new ref") return "New reference";
  return null;
}
export function voucherType(v) {
  const name = String(blank(v.VOUCHERTYPENAME) ? v["@_VCHTYPE"] || "" : v.VOUCHERTYPENAME).trim();
  return { sales: "Sales", receipt: "Receipt" }[name.toLowerCase()] || name;
}
// Read only identifying fields from other voucher types for local troubleshooting.
// Do not pass these rows to the payment importer.
export function otherVouchers(doc, period) {
  return array(doc.ENVELOPE?.BODY?.DATA?.COLLECTION?.VOUCHER)
    .filter((v) => voucherType(v) !== "Receipt")
    .map((v) => ({
      type: voucherType(v) || "(no voucher type)",
      number: String(v.VOUCHERNUMBER || "(unnumbered)"),
      date: voucherDate(v.DATE, period),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
export function unpack(doc, period) {
  const env = doc.ENVELOPE,
    col = env?.BODY?.DATA?.COLLECTION;
  if (env?.HEADER?.STATUS !== "1" || col == null)
    throw Error("Tally collection unavailable. Check company, period and HTTP configuration.");
  return array(col.VOUCHER)
    .filter((v) => ["Sales", "Receipt"].includes(voucherType(v)))
    .map((v) => {
      const type = voucherType(v),
        sale = type === "Sales",
        headerParty = blank(v.PARTYLEDGERNAME) ? "" : v.PARTYLEDGERNAME,
        number = v.VOUCHERNUMBER;
      const date = voucherDate(v.DATE, period);
      const all = entries(v, "ALLLEDGERENTRIES");
      const lines = all.length ? all : entries(v, "LEDGERENTRIES");
      // A single-entry receipt can name the cash/bank in its header.
      // The credited ledger in Particulars identifies the customer even
      // without an allocation. Bill posting still requires a full Agst Ref.
      const candidates = lines.filter((x) =>
        sale ? money(x.AMOUNT) < 0 && entries(x, "BILLALLOCATIONS").length : money(x.AMOUNT) > 0,
      );
      const canInfer = sale
        ? !headerParty
        : lines.length === 2 &&
          (!headerParty ||
            lines.some(
              (x) => nameKey(x.LEDGERNAME) === nameKey(headerParty) && money(x.AMOUNT) < 0,
            ));
      const party = canInfer && candidates.length === 1 ? candidates[0].LEDGERNAME : headerParty;
      const parties = lines.filter((l) => nameKey(l.LEDGERNAME) === nameKey(party));
      const l = parties[0],
        alloc = l ? entries(l, "BILLALLOCATIONS") : [],
        ref = alloc[0]?.NAME;
      const amount = money(l?.AMOUNT) * (sale ? -1 : 1);
      const contra = lines.find((x) => x !== l);
      const marker = String(v.NARRATION || "").match(/^\[KH:([a-f0-9-]{36})\]/)?.[1];
      const active =
        !["ISCANCELLED", "ISOPTIONAL", "ISDELETED"].some((k) => /^(yes|true|1)$/i.test(v[k])) &&
        !/^delete$/i.test(v["@_ACTION"]);
      const kind = String(alloc[0]?.BILLTYPE || "")
        .toLowerCase()
        .replace(/\s+/g, " ");
      const dateOK =
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().slice(0, 10) === date;
      function problem() {
        if (!active) return "cancelled, optional or deleted";
        if (typeof number !== "string" || !number || typeof v.GUID !== "string" || !v.GUID)
          return "missing voucher number or GUID";
        if (!dateOK) return "unrecognised voucher date";
        if (period && date > period.to) return "dated after the end of this check";
        if (!lines.length) return "no ledger lines returned by Tally";
        if (typeof party !== "string" || !party || parties.length !== 1)
          return "check the customer ledger. Expected one party entry";
        const opposite = (line, debit) =>
          /^(yes|no)$/i.test(line?.ISDEEMEDPOSITIVE) &&
          /^yes$/i.test(line.ISDEEMEDPOSITIVE) !== debit;
        if (opposite(l, sale) || (!sale && opposite(contra, true)))
          return "debit and credit indicators conflict with voucher type";
        if (!sale && lines.length !== 2)
          return "split or extra ledger lines. Expected one customer and one cash/bank ledger";
        if (
          alloc.length !== 1 ||
          !ref ||
          typeof ref !== "string" ||
          kind !== (sale ? "new ref" : "agst ref")
        )
          return sale
            ? "expected one New Ref. Check bill-wise details for this sale"
            : "bill posting requires one Agst Ref. Check the verified customer history separately";
        if (!(amount > 0) || money(alloc[0].AMOUNT) !== money(l.AMOUNT))
          return "check party amount, debit/credit sign and bill allocation amount";
        if (
          !sale &&
          (typeof contra?.LEDGERNAME !== "string" ||
            !contra.LEDGERNAME ||
            entries(contra, "BILLALLOCATIONS").length ||
            money(contra.AMOUNT) !== -amount)
        )
          return "expected an equal cash or bank debit without bill allocations";
      }
      const reason = problem();
      return {
        type,
        number,
        party,
        date,
        ref,
        amount,
        ...(!sale && {
          fingerprint: receiptFingerprint(v),
          historyReason: historyReason(lines),
        }),
        valid: !reason,
        reason,
        dateOK,
        // Only a completely absent entry list is eligible for the second read.
        // A partial/split allocation remains blocked even if another export differs.
        missingLines: !lines.length,
        headerParty,
        guid: v.GUID,
        ledger: contra?.LEDGERNAME,
        marker,
        remote: v["@_REMOTEID"],
        active,
      };
    });
}
export function voucher(cfg, b, p) {
  const receipt = p ? [{ id: p.id, amount: p.amount, date: p.date, ledger: p.ledger }] : [];
  const key = p?.id || b.id;
  let xml = tallyXml(
    { ...b, description: "[KH:" + key + "] " + b.description },
    b.id,
    cfg.sales,
    receipt,
    !p,
  ).replace(
    "</REPORTNAME>",
    () =>
      `</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escape(cfg.company)}</SVCURRENTCOMPANY></STATICVARIABLES>`,
  );
  return xml;
}
export function confirmed(doc) {
  const r = doc.RESPONSE || doc.ENVELOPE?.BODY?.DATA?.IMPORTRESULT;
  return (
    !!r &&
    r.CREATED === "1" &&
    r.ERRORS === "0" &&
    !r.LINEERROR &&
    !Number(r.ALTERED || 0) &&
    !Number(r.IGNORED || 0) &&
    !Number(r.EXCEPTIONS || 0)
  );
}

// Some voucher views expose LedgerEntries instead of AllLedgerEntries.
// The second read is optional, read-only and limited to the same company and dates.
// It may complete a header-only voucher, never replace an existing allocation.
export async function readVouchers(cfg, to, send = post) {
  const query = collection(cfg, to);
  const doc = await send(cfg, query);
  const period = { from: cfg.from, to };
  const rows = unpack(doc, period);
  const incomplete = rows.filter(
    (r) => r.active && r.guid && r.missingLines && r.dateOK && r.date >= cfg.from && r.date <= to,
  );
  if (!incomplete.length) return { doc, rows };
  const alternate = query
    .replaceAll("KhataVouchers", "KhataLedgerView")
    .replaceAll("AllLedgerEntries.", "LedgerEntries.");
  let second;
  try {
    second = unpack(await send(cfg, alternate), period);
  } catch {
    return { doc, rows };
  }
  const seen = new Map(),
    matches = new Map();
  for (const row of rows) seen.set(row.guid, (seen.get(row.guid) || 0) + 1);
  for (const row of second) matches.set(row.guid, matches.has(row.guid) ? null : row);
  for (const row of incomplete) {
    const other = matches.get(row.guid);
    if (
      seen.get(row.guid) !== 1 ||
      !other ||
      // A complete receipt can be useful for history without being bill-postable.
      // Its credits still have to match the independent paid.mjs verification.
      (!other.valid && !(other.type === "Receipt" && other.historyReason && !other.missingLines)) ||
      !other.active ||
      other.number !== row.number ||
      other.type !== row.type ||
      other.date !== row.date ||
      other.remote !== row.remote ||
      other.marker !== row.marker ||
      typeof row.headerParty !== "string" ||
      nameKey(row.headerParty) !== nameKey(other.headerParty)
    )
      continue;
    Object.assign(row, other);
  }
  return { doc, rows };
}
