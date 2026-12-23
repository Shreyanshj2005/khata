import { TallyStatus } from "./tally-status";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useBusiness } from "@/lib/business-context";
import { addBill } from "@/lib/queries";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { parseSales, tallyXml, type Sale } from "@/lib/tally";
import { formatMoney } from "@/lib/money";
import { PAYMENT_METHODS } from "@/lib/payment-methods";
type Views = Database["public"]["Views"];
const selectStyle = "w-full rounded-md border bg-background p-2 text-sm";
export function TallyPanel({
  bills,
  customers,
}: {
  bills: Views["bill_balances"]["Row"][];
  customers: Views["customer_balances"]["Row"][];
}) {
  const [expanded, setExpanded] = useState(false);
  const { businessId } = useBusiness(),
    client = useQueryClient();
  const [id, choose] = useState(""),
    [ledger, setLedger] = useState("Sales"),
    [bank, setBank] = useState("Bank"),
    [mode, setMode] = useState("both");
  const [sales, load] = useState<Sale[]>([]),
    [index, pick] = useState(0),
    [due, setDue] = useState(""),
    [paid, setPaid] = useState("0"),
    [method, setMethod] = useState("cash"),
    [busy, lock] = useState(false);
  const sale = sales[index];
  const matches = customers.filter(
    (c) => c.name?.trim().toLowerCase() === sale?.party.toLowerCase(),
  );
  const duplicate =
    sale && bills.some((b) => b.bill_number?.trim().toLowerCase() === sale.number.toLowerCase());
  function select(i: number, list = sales) {
    pick(i);
    setDue(list[i]?.date || "");
    setPaid("0");
    setMethod("cash");
  }
  async function run(fn: () => Promise<void>) {
    lock(true);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Transfer failed");
    } finally {
      lock(false);
    }
  }
  async function download() {
    const b = bills.find((b) => b.bill_id === id),
      party = customers.find((c) => c.customer_id === b?.customer_id)?.name;
    if (!b?.bill_number || !party || !b.bill_date || !b.total_amount)
      throw Error("Select a bill first.");
    if (
      customers.filter((c) => c.name?.trim().toLowerCase() === party.trim().toLowerCase())
        .length !== 1
    )
      throw Error("Customer name is ambiguous. Use distinct party ledgers.");
    const { data, error } = await supabase
      .from("payments")
      .select("id,amount,paid_at,payment_method")
      .eq("business_id", businessId)
      .eq("bill_id", id);
    if (error) throw Error(error.message);
    if (
      mode !== "sale" &&
      Math.round(data.reduce((sum, r) => sum + r.amount, 0) * 100) !==
        Math.round((b.amount_received ?? 0) * 100)
    )
      throw Error("Receipts differ from bill totals. Refresh and reconcile before export.");
    const receipts =
      mode === "sale"
        ? []
        : data.map((r) => {
            if (r.payment_method === "other")
              throw Error("Map Other receipts manually in Tally. Export sale only.");
            return {
              id: r.id,
              date: new Date(Date.parse(r.paid_at) + 19800000).toISOString().slice(0, 10),
              amount: r.amount,
              ledger: r.payment_method === "cash" ? "Cash" : bank,
            };
          });
    const xml = tallyXml(
      {
        number: b.bill_number,
        party,
        date: b.bill_date,
        amount: b.total_amount,
        description: b.description || "",
      },
      id,
      ledger,
      receipts,
      mode !== "receipts",
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([xml], { type: "application/xml" }));
    a.download = "Khata-" + b.bill_number.replace(/[^a-z0-9_-]/gi, "_") + "-" + mode + ".xml";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function save() {
    const customerId = matches[0]?.customer_id;
    if (
      !sale ||
      duplicate ||
      matches.length !== 1 ||
      !customerId ||
      !due ||
      !/^\d+(\.\d{1,2})?$/.test(paid) ||
      Number(paid) > sale.amount
    )
      throw Error("Check customer, due date and amount received.");
    await addBill(businessId, {
      customerId,
      billNumber: sale.number,
      billDate: sale.date,
      dueDate: due,
      description: sale.description,
      totalAmount: sale.amount,
      amountReceived: Number(paid),
      paymentMethod: method,
      notes: "Imported from Tally",
      requestKey: crypto.randomUUID(),
    });
    toast.success("Saved " + sale.number);
    await client.invalidateQueries();
    if (index + 1 < sales.length) select(index + 1);
  }
  return (
    <details
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      className="rounded-xl border bg-card p-4 text-sm"
    >
      <summary className="cursor-pointer font-semibold text-primary">
        TallyPrime · Desktop sync and XML
      </summary>
      {expanded && <TallyStatus shop={businessId} />}
      <fieldset disabled={busy} className="mt-4 grid min-w-0 gap-6 md:grid-cols-2">
        <section className="min-w-0 space-y-3">
          <h3 className="font-medium">Export to Tally</h3>
          <select
            aria-label="Bill to export"
            className={selectStyle}
            value={id}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">Choose a bill</option>
            {bills.map((b) => (
              <option key={b.bill_id} value={b.bill_id || ""}>
                {b.bill_number} · {formatMoney(b.total_amount)}
              </option>
            ))}
          </select>
          <label className="block">
            Sales ledger
            <Input value={ledger} onChange={(e) => setLedger(e.target.value)} />
          </label>
          <label className="block">
            Bank ledger for UPI and transfers
            <Input value={bank} onChange={(e) => setBank(e.target.value)} />
          </label>
          <select
            aria-label="Voucher types"
            className={selectStyle}
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            <option value="both">Sale + all linked receipts</option>
            <option value="sale">Sale only</option>
            <option value="receipts">All linked receipts only</option>
          </select>
          <p className="text-xs text-muted-foreground">
            INR accounting vouchers only. Match customer and ledger names in Tally. Import each
            voucher once. No GST or stock split.
          </p>
          <Button disabled={!id} onClick={() => run(download)}>
            Download XML
          </Button>
        </section>
        <section className="min-w-0 space-y-3">
          <h3 className="font-medium">Save a Tally sale in Khata</h3>
          <p>
            Choose a Sales XML file. Review each bill and enter payments already received. Receipts
            are not imported automatically.
          </p>
          <Input
            type="file"
            aria-label="Sales XML"
            accept=".xml"
            onChange={(e) => {
              const file = e.target.files?.[0];
              load([]);
              if (file)
                void run(async () => {
                  if (file.size > 10000000) throw Error("Choose an XML file below 10 MB.");
                  const bytes = new Uint8Array(await file.arrayBuffer());
                  const list = parseSales(
                    new TextDecoder(bytes[0] === 255 || bytes[1] === 0 ? "utf-16le" : "utf-8", {
                      fatal: true,
                    }).decode(bytes),
                  );
                  load(list);
                  select(0, list);
                });
            }}
          />
          {sale && (
            <>
              <select
                aria-label="Sale to review"
                className={selectStyle}
                value={index}
                onChange={(e) => select(+e.target.value)}
              >
                {sales.map((s, i) => (
                  <option key={i} value={i}>
                    {s.number} · {s.party}
                  </option>
                ))}
              </select>
              <p>
                {sale.date} · {formatMoney(sale.amount)} · {sale.party}
              </p>
              {duplicate ? (
                <p>Bill number already saved. Check the existing bill.</p>
              ) : matches.length !== 1 ? (
                <p>
                  Add a customer with this exact ledger name or resolve duplicate customer names
                  first.
                </p>
              ) : (
                <>
                  <label className="block">
                    Due date
                    <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
                  </label>
                  <label className="block">
                    Received on bill date (₹)
                    <Input
                      type="number"
                      min="0"
                      step=".01"
                      value={paid}
                      onChange={(e) => setPaid(e.target.value)}
                    />
                  </label>
                  <select
                    aria-label="Receipt method"
                    className={selectStyle}
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <Button onClick={() => run(save)}>Save reviewed bill</Button>
                </>
              )}
            </>
          )}
        </section>
      </fieldset>
    </details>
  );
}
