import { it, expect } from "vitest";
import { parseSales, tallyXml } from "@/lib/tally";
const sale = {
  party: "Ram & Co",
  number: "A<1",
  description: "Rice & dal",
  amount: 1234.56,
  date: "2026-12-23",
};
const xml = tallyXml(sale, "sale-id", "Sales", [
  { id: "receipt", date: sale.date, amount: 500.12, ledger: "Bank" },
]);
it("round-trips a credit sale and skips the linked receipt", () =>
  expect(parseSales(xml)).toEqual([sale]));
it("balances debit and credit for each voucher in paise", () => {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const vouchers = Array.from(doc.querySelectorAll("VOUCHER"));
  expect(vouchers).toHaveLength(2);
  for (const v of vouchers) {
    const lines = Array.from(v.getElementsByTagName("ALLLEDGERENTRIES.LIST"));
    expect(lines).toHaveLength(2);
    expect(
      lines.reduce(
        (sum, l) => sum + Math.round(Number(l.querySelector("AMOUNT")?.textContent) * 100),
        0,
      ),
    ).toBe(0);
  }
});
it("excludes cancelled sales", () =>
  expect(() =>
    parseSales(xml.replace("<DATE>", "<ISCANCELLED>Yes</ISCANCELLED><DATE>")),
  ).toThrow());
it("rejects invalid dates", () =>
  expect(() => parseSales(xml.replace("20261223", "20260230"))).toThrow());
it("rejects entity declarations", () =>
  expect(() => parseSales("<!DOCTYPE test>" + xml)).toThrow());
it("rejects a credit in place of the party debit", () =>
  expect(() => parseSales(xml.replace("-1234.56", "1234.56"))).toThrow());
