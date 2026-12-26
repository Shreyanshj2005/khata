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
export function unpack(doc) {
  const env = doc.ENVELOPE,
    col = env?.BODY?.DATA?.COLLECTION;
  if (env?.HEADER?.STATUS !== "1" || col == null)
    throw Error("Tally collection unavailable. Check company, period and HTTP configuration.");
  return array(col.VOUCHER)
    .filter((v) => ["Sales", "Receipt"].includes(v.VOUCHERTYPENAME || v["@_VCHTYPE"]))
    .map((v) => {
      const type = v.VOUCHERTYPENAME || v["@_VCHTYPE"],
        sale = type === "Sales",
        headerParty = v.PARTYLEDGERNAME,
        number = v.VOUCHERNUMBER;
      const date = String(v.DATE).replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
      const lines = array(v["ALLLEDGERENTRIES.LIST"] ?? v["LEDGERENTRIES.LIST"]);
      // In single-entry receipts the header can identify the receiving cash/bank.
      // Only follow a unique credit carrying the bill reference.
      const credits = lines.filter(
        (x) => Number(x.AMOUNT) > 0 && array(x["BILLALLOCATIONS.LIST"]).length,
      );
      const party =
        !sale &&
        lines.length === 2 &&
        credits.length === 1 &&
        (!headerParty || lines.some((x) => x.LEDGERNAME === headerParty && Number(x.AMOUNT) < 0))
          ? credits[0].LEDGERNAME
          : headerParty;
      const parties = lines.filter((l) => l.LEDGERNAME === party);
      const l = parties[0],
        alloc = array(l?.["BILLALLOCATIONS.LIST"]),
        ref = alloc[0]?.NAME;
      const amount = Number(l?.AMOUNT) * (sale ? -1 : 1);
      const contra = lines.find((x) => x !== l);
      const marker = String(v.NARRATION || "").match(/^\[KH:([a-f0-9-]{36})\]/)?.[1];
      const active = !["ISCANCELLED", "ISOPTIONAL", "ISDELETED"].some((k) => /^yes$/i.test(v[k]));
      const valid = !!(
        active &&
        party &&
        number &&
        v.GUID &&
        parties.length === 1 &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().slice(0, 10) === date &&
        amount > 0 &&
        /^-?\d+(\.\d{1,2})?$/.test(l.AMOUNT) &&
        alloc.length === 1 &&
        ref &&
        Number(alloc[0].AMOUNT) === Number(l.AMOUNT) &&
        (sale
          ? alloc[0].BILLTYPE === "New Ref" && ref === number
          : alloc[0].BILLTYPE === "Agst Ref" &&
            lines.length === 2 &&
            contra.LEDGERNAME &&
            !array(contra["BILLALLOCATIONS.LIST"]).length &&
            Number(contra.AMOUNT) === -amount)
      );
      return {
        type,
        number,
        party,
        date,
        ref,
        amount,
        valid,
        reason:
          valid || sale
            ? undefined
            : !party || parties.length !== 1
              ? "check the customer ledger"
              : alloc.length !== 1 || !ref || alloc[0].BILLTYPE !== "Agst Ref"
                ? "requires one Agst Ref against a bill; On Account, advances and split receipts need review"
                : "check GUID, voucher number, date and equal party credit and cash/bank debit",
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
