import { useTallyDues } from "@/lib/use-tally-dues";
import { TallyAmount, LastRead, TallyReceiptList } from "@/components/tally-dues";
import { tallyDifference, paidFor } from "@/lib/tally-due";
import { ArchiveCustomer } from "@/components/archive-customer";
import { useArchives, isArchived } from "@/lib/customer-archive";
import { TallyContact } from "@/components/tally-contact";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ManualShare, printPaymentReceipt } from "@/components/ledger-actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useBusiness } from "@/lib/business-context";
import { daysOverdue, formatDate, formatMoney, todayISO } from "@/lib/money";
import { PAYMENT_METHODS, paymentMethodLabel } from "@/lib/payment-methods";
import { addBill, customerDetailQueryOptions, recordPayment, updateCustomer } from "@/lib/queries";
import { reminderKindLabel, whatsappStatusLabel } from "@/lib/whatsapp-shared";
import { WhatsAppReminderDialog } from "@/components/whatsapp-reminder-dialog";

export const Route = createFileRoute("/_app/customer/$id")({
  head: () => ({
    meta: [
      { title: "Customer · Digital Udhaar Khata" },
      {
        name: "description",
        content: "A customer's outstanding balance, bills, and payment history.",
      },
      { property: "og:title", content: "Customer · Digital Udhaar Khata" },
      {
        property: "og:description",
        content: "A customer's outstanding balance, bills, and payment history.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CustomerDetailPage,
});

function CustomerDetailPage() {
  const { id } = Route.useParams();
  const business = useBusiness();
  const archives = useArchives(business.businessId);
  const tally = useTallyDues();
  const paise = tally.data?.balances.get(id);
  const { data } = useSuspenseQuery({
    ...customerDetailQueryOptions(business.businessId, id),
    refetchInterval: 60000,
  });

  if (!data.customer) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">This customer was not found in your khata.</p>
        <Link
          to="/customers"
          className="text-sm font-medium text-primary underline underline-offset-4"
        >
          Back to customers
        </Link>
      </div>
    );
  }

  const customer = data.customer;
  const balance = customer.balance_due ?? 0;
  const archived = !paise && isArchived(archives.data, id, customer.balance_due);

  return (
    <div className="space-y-5">
      <Link
        to="/customers"
        className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Customers
      </Link>

      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold text-foreground">{customer.name}</h1>
            <p className="text-sm text-muted-foreground">
              {customer.mobile || "No mobile number"}
              {customer.whatsapp_number ? ` · WhatsApp ${customer.whatsapp_number}` : ""}
            </p>
          </div>
          {paise !== undefined ? (
            <TallyAmount
              paise={paise}
              paid={paidFor(tally.data, id)}
              partial={!!tally.data?.history?.held}
              khata={customer.balance_due}
              large
            />
          ) : (
            <div className="text-right">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Outstanding
              </p>
              <p
                className={
                  balance > 0
                    ? "text-2xl font-semibold text-foreground"
                    : "text-2xl font-semibold text-primary"
                }
              >
                {formatMoney(balance, business.currencyCode)}
              </p>
            </div>
          )}
        </div>
        {tally.failed && (
          <p role="status" className="mt-3 text-sm">
            Could not refresh Tally balances. Verify before sending reminders.
          </p>
        )}
        {paise !== undefined && tally.data && (
          <div className="mt-3 rounded-lg bg-muted p-3">
            <LastRead data={tally.data} />
            <TallyReceiptList key={id} data={tally.data} id={id} />
            {paise === null ? (
              <p className="text-sm">
                Tally did not return a readable closing balance. Check the customer ledger.
              </p>
            ) : (
              tallyDifference(paise, customer.balance_due) && (
                <p className="text-sm">
                  Tally and Khata differ. Check opening balances, bills and receipts before
                  collecting. Payments and reminders below use Khata records.
                </p>
              )
            )}
          </div>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <MiniStat
            label={paise !== undefined ? "Khata bills" : "Total billed"}
            value={formatMoney(customer.total_billed, business.currencyCode)}
          />
          <MiniStat
            label={paise !== undefined ? "Khata payments" : "Total paid"}
            value={formatMoney(customer.total_paid, business.currencyCode)}
          />
          <MiniStat
            label={paise !== undefined ? "Khata opening" : "Opening balance"}
            value={formatMoney(customer.opening_balance, business.currencyCode)}
          />
        </div>

        {archived && (
          <p className="mt-4 text-sm font-medium text-muted-foreground">
            Archived customer · All transaction history is preserved.
          </p>
        )}
        {archives.isError && (
          <p className="mt-4 text-sm text-muted-foreground">{archives.error.message}</p>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <EditCustomerDialog
            customerId={customer.customer_id ?? id}
            name={customer.name ?? ""}
            mobile={customer.mobile ?? ""}
            whatsapp={customer.whatsapp_number ?? ""}
          />
          {archives.data && customer.balance_due === 0 && !paise && (
            <ArchiveCustomer
              archived={archived}
              key={id}
              id={id}
              name={customer.name ?? ""}
              mobile={customer.mobile ?? ""}
            />
          )}
          <AddBillDialog customerId={customer.customer_id ?? id} />
          <RecordPaymentDialog
            customerId={customer.customer_id ?? id}
            outstanding={balance}
            bills={data.bills}
          />
          <WhatsAppReminderDialog
            customerId={customer.customer_id ?? id}
            customerName={customer.name ?? "Customer"}
            bills={data.bills}
          />
        </div>
        {balance !== 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            Archive is available once the customer balance is zero.
          </p>
        )}
      </div>

      <ManualShare
        business={business.name}
        customer={customer.name ?? "Customer"}
        phone={customer.whatsapp_number || customer.mobile || ""}
        amount={balance}
        currency={business.currencyCode}
      />

      <TallyContact id={id} mobile={customer.mobile ?? ""} />
      <Tabs defaultValue="bills">
        <TabsList>
          <TabsTrigger value="bills">Bills ({data.bills.length})</TabsTrigger>
          <TabsTrigger value="payments">
            {paise !== undefined ? "Khata payments" : "Payments"} ({data.payments.length})
          </TabsTrigger>
          <TabsTrigger value="reminders">Reminders ({data.reminders.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="bills" className="mt-4 space-y-2">
          {data.bills.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No bills yet.
            </p>
          ) : (
            data.bills.map((bill) => {
              const overdue = daysOverdue(bill.due_date);
              const due = (bill.balance_due ?? 0) > 0;
              return (
                <div
                  key={bill.bill_id ?? undefined}
                  className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {bill.bill_number} · {bill.description}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Billed {formatDate(bill.bill_date)} · Due {formatDate(bill.due_date)}
                      {due && overdue !== null && overdue > 0
                        ? ` · ${overdue} day${overdue === 1 ? "" : "s"} overdue`
                        : ""}
                    </p>
                  </div>
                  <div className="shrink-0 space-y-2 text-right">
                    <p className="text-sm font-semibold text-foreground">
                      {formatMoney(bill.balance_due, business.currencyCode)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      of {formatMoney(bill.total_amount, business.currencyCode)}
                    </p>
                    <ManualShare
                      business={business.name}
                      customer={customer.name ?? "Customer"}
                      phone={customer.whatsapp_number || customer.mobile || ""}
                      amount={bill.balance_due ?? 0}
                      currency={business.currencyCode}
                      billNumber={bill.bill_number ?? "Bill"}
                    />
                  </div>
                </div>
              );
            })
          )}
        </TabsContent>

        <TabsContent value="payments" className="mt-4 space-y-2">
          {data.payments.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              {paise !== undefined
                ? "No payments posted to Khata. Check Tally receipts above."
                : "No payments recorded yet."}
            </p>
          ) : (
            data.payments.map((payment) => (
              <div
                key={payment.id}
                className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {paymentMethodLabel(payment.payment_method)}
                    {payment.reference ? ` · ${payment.reference}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(payment.paid_at)}
                    {payment.notes ? ` · ${payment.notes}` : ""}
                  </p>
                </div>
                <div className="shrink-0 space-y-2 text-right">
                  <p className="text-sm font-semibold text-primary">
                    {formatMoney(payment.amount, business.currencyCode)}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (
                        !printPaymentReceipt({
                          business: business.name,
                          customer: customer.name ?? "Customer",
                          mobile: customer.mobile ?? "",
                          amount: payment.amount,
                          currency: business.currencyCode,
                          date: payment.paid_at,
                          method: paymentMethodLabel(payment.payment_method),
                          reference: payment.reference || payment.id,
                        })
                      )
                        toast.error("Allow pop-ups to print the receipt.");
                    }}
                  >
                    Print receipt
                  </Button>
                </div>
              </div>
            ))
          )}
        </TabsContent>

        <TabsContent value="reminders" className="mt-4 space-y-2">
          {data.reminders.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No WhatsApp reminders sent to this customer yet.
            </p>
          ) : (
            data.reminders.map((reminder) => (
              <div key={reminder.id} className="rounded-xl border border-border bg-card px-4 py-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      {reminderKindLabel(reminder.kind)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDate(reminder.created_at)}
                    </p>
                  </div>
                  <p
                    className={
                      ["failed", "unknown"].includes(reminder.status)
                        ? "shrink-0 text-xs font-medium text-destructive"
                        : "shrink-0 text-xs font-medium text-muted-foreground"
                    }
                  >
                    {whatsappStatusLabel(reminder.status)}
                  </p>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{reminder.message_preview}</p>
                {reminder.last_error ? (
                  <p className="mt-2 text-xs text-destructive">{reminder.last_error}</p>
                ) : null}
              </div>
            ))
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-semibold text-foreground">{value}</p>
    </div>
  );
}

function nextNumber() {
  return "B-" + crypto.randomUUID().slice(0, 13).toUpperCase();
}
function AddBillDialog({ customerId }: { customerId: string }) {
  const business = useBusiness();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [billNumber, setBillNumber] = useState(nextNumber);
  const [billDate, setBillDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(todayISO());
  const [description, setDescription] = useState("");
  const [totalAmount, setTotalAmount] = useState("");
  const [amountReceived, setAmountReceived] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [notes, setNotes] = useState("");

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const total = Number(totalAmount);
    const received = Number(amountReceived) || 0;

    if (!Number.isFinite(total) || total <= 0) {
      toast.error("Enter a bill amount greater than zero.");
      return;
    }
    if (received < 0 || received > total) {
      toast.error("Amount received must be between zero and the bill amount.");
      return;
    }

    setBusy(true);
    try {
      await addBill(business.businessId, {
        customerId,
        billNumber,
        billDate,
        dueDate,
        description,
        totalAmount: total,
        amountReceived: received,
        paymentMethod,
        notes,
      });
      toast.success("Bill saved.");
      setOpen(false);
      setBillNumber(nextNumber());
      setDescription("");
      setTotalAmount("");
      setAmountReceived("0");
      setNotes("");
      await queryClient.invalidateQueries({
        queryKey: ["customer", business.businessId, customerId],
      });
      await queryClient.invalidateQueries({ queryKey: ["customer-archives", business.businessId] });
      await queryClient.invalidateQueries({ queryKey: ["customers", business.businessId] });
      await queryClient.invalidateQueries({ queryKey: ["bills", business.businessId] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard", business.businessId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the bill.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          Add bill
          <span className="sr-only"> for this customer</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add bill</DialogTitle>
          <DialogDescription>Record what this customer owes you.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="bill-number">Bill number</Label>
              <Input
                id="bill-number"
                value={billNumber}
                onChange={(event) => setBillNumber(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bill-date">Bill date</Label>
              <Input
                id="bill-date"
                type="date"
                value={billDate}
                onChange={(event) => setBillDate(event.target.value)}
                required
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="bill-due">Due date</Label>
            <Input
              id="bill-due"
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="bill-description">Description</Label>
            <Input
              id="bill-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="e.g. 2 bags rice, 1 tin oil"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="bill-total">Total amount</Label>
              <Input
                id="bill-total"
                type="number"
                min="0"
                step="0.01"
                value={totalAmount}
                onChange={(event) => setTotalAmount(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="bill-received">Received now</Label>
              <Input
                id="bill-received"
                type="number"
                min="0"
                step="0.01"
                value={amountReceived}
                onChange={(event) => setAmountReceived(event.target.value)}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="bill-method">Payment method</Label>
            <Select value={paymentMethod} onValueChange={setPaymentMethod}>
              <SelectTrigger id="bill-method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_METHODS.map((method) => (
                  <SelectItem key={method.value} value={method.value}>
                    {method.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="bill-notes">Notes</Label>
            <Textarea
              id="bill-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Optional"
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save bill"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RecordPaymentDialog({
  customerId,
  outstanding,
  bills,
}: {
  customerId: string;
  outstanding: number;
  bills: { bill_id: string | null; bill_number: string | null; balance_due: number | null }[];
}) {
  const business = useBusiness();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [billId, setBillId] = useState("overall");
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paidAt, setPaidAt] = useState(todayISO());
  const [notes, setNotes] = useState("");

  const unpaidBills = bills.filter((bill) => (bill.balance_due ?? 0) > 0 && bill.bill_id);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const value = Number(amount);

    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Enter a payment amount greater than zero.");
      return;
    }

    setBusy(true);
    try {
      await recordPayment(business.businessId, {
        customerId,
        billId: billId === "overall" ? null : billId,
        amount: value,
        paymentMethod,
        paidAt,
        notes,
      });
      toast.success("Payment recorded.");
      setOpen(false);
      setBillId("overall");
      setAmount("");
      setNotes("");
      await queryClient.invalidateQueries({
        queryKey: ["customer", business.businessId, customerId],
      });
      await queryClient.invalidateQueries({ queryKey: ["customer-archives", business.businessId] });
      await queryClient.invalidateQueries({ queryKey: ["customers", business.businessId] });
      await queryClient.invalidateQueries({ queryKey: ["bills", business.businessId] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard", business.businessId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not record the payment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">Record payment</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            Outstanding balance: {formatMoney(outstanding, business.currencyCode)}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="payment-bill">Apply to</Label>
            <Select value={billId} onValueChange={setBillId}>
              <SelectTrigger id="payment-bill">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="overall">Overall balance</SelectItem>
                {unpaidBills.map((bill) => (
                  <SelectItem key={bill.bill_id ?? undefined} value={bill.bill_id ?? ""}>
                    {bill.bill_number} · {formatMoney(bill.balance_due, business.currencyCode)} due
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="payment-amount">Amount</Label>
              <Input
                id="payment-amount"
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="payment-date">Date</Label>
              <Input
                id="payment-date"
                type="date"
                value={paidAt}
                onChange={(event) => setPaidAt(event.target.value)}
                required
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="payment-method">Payment method</Label>
            <Select value={paymentMethod} onValueChange={setPaymentMethod}>
              <SelectTrigger id="payment-method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_METHODS.map((method) => (
                  <SelectItem key={method.value} value={method.value}>
                    {method.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="payment-notes">Notes</Label>
            <Textarea
              id="payment-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Optional"
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save payment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditCustomerDialog({
  customerId,
  name,
  mobile,
  whatsapp,
}: {
  customerId: string;
  name: string;
  mobile: string;
  whatsapp: string;
}) {
  const business = useBusiness();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draftName, setDraftName] = useState(name);
  const [draftMobile, setDraftMobile] = useState(mobile);
  const [draftWhatsapp, setDraftWhatsapp] = useState(whatsapp);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (draftName.trim().length < 2) {
      toast.error("Enter a customer name.");
      return;
    }
    setBusy(true);
    try {
      const { supabase } = await import("@/integrations/supabase/client");
      const { data, error } = await supabase
        .from("customers")
        .select("notes")
        .eq("business_id", business.businessId)
        .eq("id", customerId)
        .single();
      if (error) throw new Error(error.message);
      await updateCustomer(business.businessId, customerId, {
        name: draftName,
        mobile: draftMobile,
        whatsappNumber: draftWhatsapp,
        notes: data.notes ?? "",
      });
      await client.invalidateQueries();
      setOpen(false);
      toast.success("Customer updated.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update customer.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDraftName(name);
          setDraftMobile(mobile);
          setDraftWhatsapp(whatsapp);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">Edit customer</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit customer</DialogTitle>
          <DialogDescription>Update contact details for this customer.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="edit-name">Name</Label>
            <Input
              id="edit-name"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-mobile">Mobile</Label>
            <Input
              id="edit-mobile"
              value={draftMobile}
              onChange={(e) => setDraftMobile(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-whatsapp">WhatsApp</Label>
            <Input
              id="edit-whatsapp"
              value={draftWhatsapp}
              onChange={(e) => setDraftWhatsapp(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button disabled={busy} type="submit">
              {busy ? "Saving�" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
