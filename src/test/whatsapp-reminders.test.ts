import { describe, expect, it } from "vitest";

import {
  automaticReminderKind,
  buildReminderBody,
  isValidWhatsappRecipient,
  normalizeWhatsappNumber,
  reminderTemplateParameters,
} from "@/lib/whatsapp-shared";

describe("automatic WhatsApp reminder timing", () => {
  it("queues a reminder one day before the due date", () => {
    expect(automaticReminderKind("2026-12-19", 500, "2026-12-18")).toBe("before_due");
  });

  it("queues a reminder on the due date", () => {
    expect(automaticReminderKind("2026-12-18", 500, "2026-12-18")).toBe("due_today");
  });

  it("queues one reminder on the first overdue day", () => {
    expect(automaticReminderKind("2026-12-17", 500, "2026-12-18")).toBe("overdue");
  });

  it("does not queue a second overdue reminder on later days", () => {
    expect(automaticReminderKind("2026-12-16", 500, "2026-12-18")).toBeNull();
  });

  it("stops reminders when the bill has zero balance", () => {
    expect(automaticReminderKind("2026-12-18", 0, "2026-12-18")).toBeNull();
  });

  it("does not queue a bill without a due date", () => {
    expect(automaticReminderKind(null, 500, "2026-12-18")).toBeNull();
  });
});

describe("WhatsApp recipients and message content", () => {
  it("adds India's country code to a ten-digit mobile number", () => {
    expect(normalizeWhatsappNumber("98765 43210")).toBe("919876543210");
  });

  it("keeps an existing international country code and removes punctuation", () => {
    expect(normalizeWhatsappNumber("+91 98765-43210")).toBe("919876543210");
  });

  it("rejects a number that is too short", () => {
    expect(isValidWhatsappRecipient("12345")).toBe(false);
  });

  it("uses the current outstanding amount in the template parameters", () => {
    const parameters = reminderTemplateParameters({
      customerName: "Ramesh Kumar",
      businessName: "Sharma General Store",
      amountDue: 300,
      billNumber: "BILL-0001",
      dueDate: "2026-12-18",
    });
    expect(parameters[2]).toEqual({ type: "text", text: "300.00" });
    expect(parameters).toHaveLength(5);
  });

  it("writes a clear reminder for the selected bill", () => {
    expect(
      buildReminderBody({
        customerName: "Ramesh Kumar",
        businessName: "Sharma General Store",
        amountDue: 300,
        billNumber: "BILL-0001",
        dueDate: "2026-12-18",
      }),
    ).toContain("₹300.00 for bill BILL-0001");
  });
});
