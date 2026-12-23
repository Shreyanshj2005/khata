import { describe, expect, it } from "vitest";

import { daysOverdue, formatMoney } from "@/lib/money";

// The khata must only call a bill "overdue" after its due date has passed.
// A bill due today is still due today, not overdue.
describe("overdue rule", () => {
  const today = new Date(Date.now() + 19800000);
  const iso = (offsetDays: number) => {
    const date = new Date(today.getTime() + offsetDays * 86400000);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
      date.getUTCDate(),
    ).padStart(2, "0")}`;
  };

  it("treats a bill due today as not yet overdue", () => {
    expect(daysOverdue(iso(0))).toBe(0);
  });

  it("counts a bill due yesterday as one day overdue", () => {
    expect(daysOverdue(iso(-1))).toBe(1);
  });

  it("counts a bill due tomorrow as not overdue", () => {
    expect(daysOverdue(iso(1))).toBe(-1);
  });

  it("returns no overdue status when a bill has no due date", () => {
    expect(daysOverdue(null)).toBeNull();
  });
});

describe("money formatting", () => {
  it("shows outstanding amounts in rupees with exact paise", () => {
    expect(formatMoney(1250.5, "INR")).toBe("₹1,250.50");
  });

  it("shows zero for a settled balance", () => {
    expect(formatMoney(0, "INR")).toBe("₹0.00");
  });
});
