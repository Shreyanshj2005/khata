import { moneyPaise } from "./tally.mjs";
const array = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const first = (...inputs) =>
  inputs
    .flatMap(array)
    .find((x) => typeof x === "string" && x.trim())
    ?.trim() || "";
const norm = (s) => s.trim().toLowerCase();
export function debtorCollection(
  cfg,
  to = new Date(Date.now() + 19800000).toISOString().slice(0, 10),
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) throw Error("Invalid balance date");
  const company = cfg.company
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>KhataDebtors</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${company}</SVCURRENTCOMPANY><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVTODATE TYPE="Date">${to.replaceAll("-", "")}</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="KhataDebtors" ISMODIFY="No"><TYPE>Ledger</TYPE><CHILDOF>$$GroupSundryDebtors</CHILDOF><BELONGSTO>Yes</BELONGSTO><FETCH>GUID,Name,Parent,ClosingBalance,LedgerMobile,LedgerPhone,Address,PartyGSTIN,BillCreditPeriod,LedMailingDetails.*,LedGSTRegDetails.*</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
export function mobile(raw) {
  const digits = raw.replace(/[\s()+-]/g, "");
  return digits.match(/^(?:0091|91|0)?([6-9]\d{9})$/)?.[1] || "";
}
export function debtors(doc) {
  const env = doc.ENVELOPE,
    col = env?.BODY?.DATA?.COLLECTION;
  if (env?.HEADER?.STATUS !== "1" || col == null)
    throw Error("Tally debtor collection unavailable. Check company and Tally permissions.");
  return array(col.LEDGER).map((l) => {
    // Tally uses a negative sign for debtors' debit balances. A missing field
    // is never evidence of a settled ledger.
    const closing = moneyPaise(l.CLOSINGBALANCE);
    const mailing = array(l["LEDMAILINGDETAILS.LIST"]).at(-1);
    const registration = array(l["LEDGSTREGDETAILS.LIST"]).at(-1);
    const addr = mailing?.["ADDRESS.LIST"] ?? l["ADDRESS.LIST"] ?? l.ADDRESS;
    const address = array(addr)
      .flatMap((a) => array(a?.ADDRESS ?? a))
      .filter((a) => typeof a === "string" && a.trim())
      .join(", ");
    const days = first(l.BILLCREDITPERIOD).match(/^(\d{1,3})(?:\s*days?)?$/i);
    const gst = first(registration?.GSTIN, l.PARTYGSTIN).toUpperCase();
    return {
      name: first(l["@_NAME"], l.NAME, l["LANGUAGENAME.LIST"]?.["NAME.LIST"]?.NAME),
      guid: first(l.GUID),
      ...(Number.isSafeInteger(closing) ? { closingPaise: closing === 0 ? 0 : -closing } : {}),
      mobile: mobile(first(l.LEDGERMOBILE, l.LEDGERPHONE)),
      address,
      gstin: /^[0-9A-Z]{15}$/.test(gst) ? gst : "",
      days: days && +days[1] <= 365 ? +days[1] : null,
    };
  });
}
export async function importLedgers(cfg, store, rows) {
  const issues = [],
    done = [],
    plans = [],
    allowed = new Map(),
    changed = [];
  const countBy = (field) => {
    const counts = new Map();
    for (const row of rows) {
      const v = norm(row[field]);
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    return counts;
  };
  const names = countBy("name"),
    guids = countBy("guid"),
    numbers = countBy("mobile");
  const links = new Map((await store.customerLinks()).map((l) => [l.guid, l]));
  const accept = (r, id) => {
    allowed.set(norm(r.name), { id, days: r.days, name: r.name });
  };
  for (const r of rows) {
    if (
      !r.guid ||
      !r.name ||
      names.get(norm(r.name)) !== 1 ||
      guids.get(norm(r.guid)) !== 1 ||
      (r.mobile && numbers.get(r.mobile) > 1)
    ) {
      issues.push("Check duplicate or incomplete ledger " + (r.name || r.guid));
      continue;
    }
    const l = links.get(r.guid);
    if (
      l &&
      l.ledger_name === r.name &&
      l.address === r.address &&
      l.source_mobile === r.mobile &&
      l.credit_days === r.days &&
      l.gstin === r.gstin
    ) {
      accept(r, l.customer_id);
      continue;
    }
    changed.push(r);
  }
  for (let i = 0; i < changed.length; i += 100) {
    const batch = changed.slice(i, i + 100);
    const result = await store.importCustomers(
      batch.map(({ name, guid, mobile, address, gstin, days }) => ({
        name,
        guid,
        mobile,
        address,
        gstin,
        days,
      })),
    );
    if (!Array.isArray(result) || result.length !== batch.length)
      throw Error("Incomplete customer import response");
    for (const [j, out] of result.entries()) {
      const r = batch[j];
      if (out.guid !== r.guid || out.error || (!cfg.preview && !out.id)) {
        issues.push("Ledger " + r.name + " · " + (out.error || "check mapping"));
        continue;
      }
      accept(r, out.id || "preview:" + r.guid);
      (cfg.preview ? plans : done).push(out.action + " customer " + r.name);
    }
  }
  return { allowed, issues, done, plans };
}
