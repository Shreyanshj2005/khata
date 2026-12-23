export type Sale = {
  number: string;
  date: string;
  party: string;
  amount: number;
  description: string;
};
export type Receipt = { id: string; date: string; amount: number; ledger: string };
const xml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
function entry(name: string, amount: number, ref = "", kind = "") {
  if (!name.trim() || !Number.isFinite(amount) || !amount)
    throw Error("Check ledger names and amounts.");
  return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(name.trim())}</LEDGERNAME><ISDEEMEDPOSITIVE>${amount < 0 ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${amount.toFixed(2)}</AMOUNT>${ref ? `<BILLALLOCATIONS.LIST><NAME>${xml(ref)}</NAME><BILLTYPE>${kind}</BILLTYPE><AMOUNT>${amount.toFixed(2)}</AMOUNT></BILLALLOCATIONS.LIST>` : ""}</ALLLEDGERENTRIES.LIST>`;
}
export function tallyXml(
  s: Sale,
  id: string,
  salesLedger: string,
  receipts: Receipt[],
  includeSale = true,
) {
  const voucher = (key: string, type: string, date: string, num: string, entries: string) =>
    `<TALLYMESSAGE><VOUCHER REMOTEID="${xml(key)}" VCHTYPE="${type}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${date.replaceAll("-", "")}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${xml(num)}</VOUCHERNUMBER><PARTYLEDGERNAME>${xml(s.party)}</PARTYLEDGERNAME><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE><NARRATION>${xml(s.description)}</NARRATION>${entries}</VOUCHER></TALLYMESSAGE>`;
  if (s.amount <= 0 || receipts.some((r) => r.amount <= 0))
    throw Error("Only positive sales and receipts are supported.");
  const sale = includeSale
    ? voucher(
        id,
        "Sales",
        s.date,
        s.number,
        entry(s.party, -s.amount, s.number, "New Ref") + entry(salesLedger, s.amount),
      )
    : "";
  const payments = receipts
    .map((r) =>
      voucher(
        r.id,
        "Receipt",
        r.date,
        "R-" + r.id.slice(0, 12),
        entry(r.ledger, -r.amount) + entry(s.party, r.amount, s.number, "Agst Ref"),
      ),
    )
    .join("");
  if (!sale && !payments) throw Error("No receipts selected.");
  return `<?xml version="1.0" encoding="UTF-8"?><ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC><REQUESTDATA>${sale}${payments}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}
export function parseSales(raw: string): Sale[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw Error("Unsupported XML declarations.");
  const doc = new DOMParser().parseFromString(raw.replace(/&#0*4;/g, ""), "application/xml");
  if (doc.querySelector("parsererror")) throw Error("Invalid XML. Export Tally vouchers as XML.");
  const get = (node: Element, tag: string) =>
    Array.from(node.children)
      .find((c) => c.tagName === tag)
      ?.textContent?.trim() || "";
  const sales: Sale[] = [];
  for (const v of Array.from(doc.getElementsByTagName("VOUCHER"))) {
    if (
      (get(v, "VOUCHERTYPENAME") || v.getAttribute("VCHTYPE"))?.toLowerCase() !== "sales" ||
      ["ISCANCELLED", "ISOPTIONAL", "ISDELETED"].some((t) => get(v, t).toLowerCase() === "yes") ||
      v.getAttribute("ACTION")?.toLowerCase() === "delete"
    )
      continue;
    const party = get(v, "PARTYLEDGERNAME"),
      number = get(v, "VOUCHERNUMBER"),
      date = get(v, "DATE").replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
    const lines = Array.from(v.children).filter(
      (l) =>
        ["ALLLEDGERENTRIES.LIST", "LEDGERENTRIES.LIST"].includes(l.tagName) &&
        get(l, "LEDGERNAME") === party,
    );
    const rawAmount = lines.length === 1 ? get(lines[0]!, "AMOUNT") : "";
    if (
      !party ||
      !number ||
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      !/^-[0-9]+(\.\d{1,2})?$/.test(rawAmount) ||
      Number(rawAmount) >= 0
    )
      throw Error(
        "Check date, number and single INR party debit for sale " + (number || "(unnumbered)"),
      );
    sales.push({
      party,
      number,
      date,
      amount: -Number(rawAmount),
      description: get(v, "NARRATION") || "Tally sale",
    });
  }
  if (!sales.length) throw Error("No active Sales vouchers found.");
  return sales;
}
