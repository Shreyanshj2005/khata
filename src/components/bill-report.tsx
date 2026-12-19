import { useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBusiness } from "@/lib/business-context";
import { billsQueryOptions, customersQueryOptions } from "@/lib/queries";
import { formatMoney, todayISO } from "@/lib/money";

function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function BillReport() {
  const business = useBusiness();
  const { data: bills } = useSuspenseQuery(billsQueryOptions(business.businessId));
  const { data: customers } = useSuspenseQuery(customersQueryOptions(business.businessId));
  const [mode, setMode] = useState("daily");
  const [date, setDate] = useState(todayISO());
  const [customerId, setCustomerId] = useState("");
  const names = new Map(customers.map((c) => [c.customer_id, c.name]));
  const rows = bills.filter((b) => {
    if (mode === "outstanding") return (b.balance_due ?? 0) > 0;
    if (mode === "customer") return !!customerId && b.customer_id === customerId;
    if (mode === "monthly") return b.bill_date?.slice(0, 7) === date.slice(0, 7);
    return b.bill_date === date;
  });
  const total = rows.reduce((sum, b) => sum + (b.total_amount ?? 0), 0);
  const due = rows.reduce((sum, b) => sum + (b.balance_due ?? 0), 0);
  function exportCsv() {
    const lines = [
      ["Bill", "Customer", "Date", "Total", "Outstanding"],
      ...rows.map((b) => [
        b.bill_number,
        names.get(b.customer_id) ?? "",
        b.bill_date,
        b.total_amount,
        b.balance_due,
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob(["\ufeff" + lines.map((row) => row.map(csvCell).join(",")).join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "khata-bills-" + mode + ".csv";
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="font-semibold">Bill reports</h2>
      <div className="flex flex-wrap gap-2">
        <select
          className="rounded-md border border-input bg-background px-3"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          aria-label="Report type"
        >
          <option value="daily">Daily</option>
          <option value="monthly">Monthly</option>
          <option value="customer">Customer</option>
          <option value="outstanding">Outstanding</option>
        </select>
        {(mode === "daily" || mode === "monthly") && (
          <Input
            className="w-auto"
            aria-label="Report date"
            type={mode === "monthly" ? "month" : "date"}
            value={mode === "monthly" ? date.slice(0, 7) : date}
            onChange={(e) => setDate(e.target.value)}
          />
        )}
        {mode === "customer" && (
          <select
            className="rounded-md border border-input bg-background px-3"
            aria-label="Customer"
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
          >
            <option value="">Select customer</option>
            {customers.map((c) => (
              <option key={c.customer_id} value={c.customer_id ?? ""}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <Button variant="outline" onClick={exportCsv} disabled={!rows.length}>
          Export CSV
        </Button>
      </div>
      <p className="text-sm">
        {rows.length} bills � Billed {formatMoney(total, business.currencyCode)} � Outstanding{" "}
        {formatMoney(due, business.currencyCode)}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              {["Bill", "Customer", "Date", "Total", "Due"].map((h) => (
                <th key={h} className="p-2">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.bill_id} className="border-t border-border">
                <td className="p-2">{b.bill_number}</td>
                <td className="p-2">{names.get(b.customer_id) ?? "Customer"}</td>
                <td className="p-2">{b.bill_date}</td>
                <td className="p-2">{formatMoney(b.total_amount, business.currencyCode)}</td>
                <td className="p-2">{formatMoney(b.balance_due, business.currencyCode)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="text-sm text-muted-foreground">No bills for this report.</p>}
    </section>
  );
}
