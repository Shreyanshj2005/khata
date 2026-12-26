export const PHOTO_TEMPLATE = "khata_bill_photo_reminder";
export const WHATSAPP_TEMPLATE_NAME = "khata_payment_reminder";
export const WHATSAPP_TEMPLATE_LANGUAGE = "en_US";
export const WHATSAPP_TEMPLATE_BODY =
  "Hello {{1}}, this is {{2}}. Your outstanding balance is ₹{{3}} for bill {{4}}, due on {{5}}. Please pay when convenient or reply here if you have already paid.";

export type AutomaticReminderKind = "before_due" | "due_today" | "overdue";

const DAY_MS = 86_400_000;

export function automaticReminderKind(
  dueDate: string | null | undefined,
  balanceDue: number,
  today: string,
): AutomaticReminderKind | null {
  if (!dueDate || balanceDue <= 0) return null;
  const due = Date.parse(`${dueDate}T00:00:00Z`);
  const current = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(due) || !Number.isFinite(current)) return null;

  const difference = Math.round((due - current) / DAY_MS);
  if (difference === 1) return "before_due";
  if (difference === 0) return "due_today";
  if (difference === -1) return "overdue";
  return null;
}

export function normalizeWhatsappNumber(raw: string | null | undefined): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

export function isValidWhatsappRecipient(raw: string | null | undefined): boolean {
  const normalized = normalizeWhatsappNumber(raw);
  return normalized.length >= 8 && normalized.length <= 15;
}

export function reminderKindLabel(kind: string): string {
  switch (kind) {
    case "before_due":
      return "One day before due";
    case "due_today":
      return "Due today";
    case "overdue":
      return "One day overdue";
    case "manual":
      return "Manual reminder";
    default:
      return kind;
  }
}

export function whatsappStatusLabel(status: string): string {
  switch (status) {
    case "pending":
      return "Queued";
    case "sending":
      return "Sending";
    case "accepted":
      return "Accepted by WhatsApp";
    case "sent":
      return "Sent";
    case "delivered":
      return "Delivered";
    case "read":
      return "Read";
    case "failed":
      return "Failed";
    case "unknown":
      return "Needs review";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

export function buildReminderBody(input: {
  customerName: string;
  businessName: string;
  amountDue: number;
  billNumber: string;
  dueDate: string;
}): string {
  return `Hello ${input.customerName}, this is ${input.businessName}. Your outstanding balance is ₹${input.amountDue.toFixed(2)} for bill ${input.billNumber}, due on ${input.dueDate}. Please pay when convenient or reply here if you have already paid.`;
}

export function reminderTemplateParameters(input: {
  customerName: string;
  businessName: string;
  amountDue: number;
  billNumber: string;
  dueDate: string;
}): { type: "text"; text: string }[] {
  return [
    { type: "text", text: input.customerName },
    { type: "text", text: input.businessName },
    { type: "text", text: input.amountDue.toFixed(2) },
    { type: "text", text: input.billNumber },
    { type: "text", text: input.dueDate },
  ];
}
