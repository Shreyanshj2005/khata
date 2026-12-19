import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatMoney, formatDate } from "@/lib/money";

export function indianWhatsAppNumber(raw: string): string | null {
  const digits = raw.replace(/[\s()-]/g, "").replace(/^\+/, "");
  if (/^[6-9]\d{9}$/.test(digits)) return "91" + digits;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits;
  return null;
}

export function ManualShare(props: {
  business: string;
  customer: string;
  phone: string;
  amount: number;
  currency: string;
  billNumber?: string;
}) {
  const [language, setLanguage] = useState("en");
  const phone = indianWhatsAppNumber(props.phone);
  const amount = formatMoney(props.amount, props.currency);
  const message =
    language === "hi"
      ? `नमस्ते ${props.customer}, ${props.business} में ${props.billNumber ? `बिल ${props.billNumber} की` : "आपकी"} बकाया राशि ${amount} है। कृपया भुगतान करें। धन्यवाद।`
      : `Hello ${props.customer}, your ${props.billNumber ? `bill ${props.billNumber} at` : "outstanding balance at"} ${props.business} is ${amount}. Please arrange payment. Thank you.`;
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm">
        Message language
        <select
          className="rounded border border-input bg-background p-1"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
        >
          <option value="en">English</option>
          <option value="hi">Hindi</option>
        </select>
      </label>
      {phone ? (
        <Button asChild variant="outline">
          <a
            href={`https://wa.me/${phone}?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noreferrer"
          >
            {props.billNumber ? "Share bill on WhatsApp" : "Open WhatsApp reminder"}
          </a>
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">
          Add a valid Indian mobile number to share on WhatsApp.
        </p>
      )}
      <p className="text-xs text-muted-foreground">WhatsApp opens with a draft. Send it there.</p>
    </div>
  );
}

export function printPaymentReceipt(data: {
  business: string;
  customer: string;
  mobile: string;
  amount: number;
  currency: string;
  date: string;
  method: string;
  reference: string;
}) {
  const popup = window.open("", "_blank", "width=680,height=720");
  if (!popup) return false;
  const doc = popup.document;
  doc.title = "Payment receipt";
  const style = doc.createElement("style");
  style.textContent =
    "body{font:16px system-ui,sans-serif;color:#17212b;max-width:560px;margin:40px auto;padding:20px}h1{margin:0 0 8px}h2{border-bottom:2px solid #17745b;padding-bottom:12px}dl{display:grid;grid-template-columns:1fr 2fr;gap:12px}dt{color:#52616d}dd{margin:0;font-weight:600}.amount{font-size:26px;color:#17745b}@media print{body{margin:0}}";
  doc.head.appendChild(style);
  const heading = doc.createElement("h1");
  heading.textContent = data.business;
  const sub = doc.createElement("h2");
  sub.textContent = "Payment receipt";
  const amount = doc.createElement("p");
  amount.className = "amount";
  amount.textContent = formatMoney(data.amount, data.currency);
  const list = doc.createElement("dl");
  for (const [label, value] of [
    ["Customer", data.customer],
    ["Mobile", data.mobile || "—"],
    ["Date", formatDate(data.date)],
    ["Method", data.method],
    ["Reference", data.reference],
  ]) {
    const term = doc.createElement("dt");
    const detail = doc.createElement("dd");
    term.textContent = label ?? "";
    detail.textContent = value ?? "";
    list.append(term, detail);
  }
  doc.body.append(heading, sub, amount, list);
  popup.focus();
  popup.print();
  return true;
}
