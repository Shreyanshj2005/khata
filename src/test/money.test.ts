import { describe, expect, it } from "vitest";
import { formatDate, formatMoney } from "@/lib/money";

describe("ledger display", () => {
  it("formats Indian amounts with Indian digit grouping", () => {
    expect(formatMoney(123456.5)).toContain("1,23,456.50");
  });

  it("handles missing and non-finite amounts", () => {
    expect(formatMoney(null)).toBe(formatMoney(0));
    expect(formatMoney(Number.NaN)).toBe(formatMoney(0));
  });

  it("handles missing and invalid dates", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate("invalid")).toBe("invalid");
  });
});
