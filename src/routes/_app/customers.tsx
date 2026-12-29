import { paidFor } from "@/lib/tally-due";
import { useTallyDues } from "@/lib/use-tally-dues";
import { TallyAmount, TallyOverview } from "@/components/tally-dues";
import { ArchiveCustomer } from "@/components/archive-customer";
import { useArchives, isArchived } from "@/lib/customer-archive";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Plus, Search } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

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
import { Textarea } from "@/components/ui/textarea";
import { useBusiness } from "@/lib/business-context";
import { formatMoney } from "@/lib/money";
import { addCustomer, customersQueryOptions } from "@/lib/queries";

export const Route = createFileRoute("/_app/customers")({
  head: () => ({
    meta: [
      { title: "Customers · Digital Udhaar Khata" },
      {
        name: "description",
        content: "Your customer list with each person's outstanding balance.",
      },
      { property: "og:title", content: "Customers · Digital Udhaar Khata" },
      {
        property: "og:description",
        content: "Your customer list with each person's outstanding balance.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CustomersPage,
});

function CustomersPage() {
  const business = useBusiness();
  const archives = useArchives(business.businessId);
  const tally = useTallyDues();
  const amount = (id: string | null) => tally.data?.balances.get(id ?? "");
  const hasTallyBalance = (id: string | null) => !!amount(id);
  const { data: customers } = useSuspenseQuery({
    ...customersQueryOptions(business.businessId),
    refetchInterval: 60000,
  });
  const [search, setSearch] = useState("");

  const [showArchive, setShowArchive] = useState(false);
  const archivedView = showArchive && !!archives.data;
  const archivedCount = customers.filter(
    (c) =>
      !hasTallyBalance(c.customer_id) && isArchived(archives.data, c.customer_id, c.balance_due),
  ).length;
  const filtered = customers.filter((customer) => {
    if (
      (!hasTallyBalance(customer.customer_id) &&
        isArchived(archives.data, customer.customer_id, customer.balance_due)) !== archivedView
    )
      return false;
    const needle = search.trim().toLowerCase();
    if (!needle) return true;
    return (
      (customer.name ?? "").toLowerCase().includes(needle) ||
      (customer.mobile ?? "").toLowerCase().includes(needle)
    );
  });

  if (tally.data)
    filtered.sort(
      (a, b) =>
        (amount(b.customer_id) ?? Math.round((b.balance_due ?? 0) * 100)) -
        (amount(a.customer_id) ?? Math.round((a.balance_due ?? 0) * 100)),
    );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Customers</h1>
          <p className="text-sm text-muted-foreground">
            {customers.length} {customers.length === 1 ? "customer" : "customers"} in your khata.
          </p>
        </div>
        <AddCustomerDialog />
      </div>

      <TallyOverview {...tally} />
      {archives.isError ? (
        <p role="alert" className="text-sm text-muted-foreground">
          {archives.error.message}{" "}
          <Button variant="link" onClick={() => void archives.refetch()}>
            Retry
          </Button>
        </p>
      ) : archives.isPending ? (
        <p role="status" className="text-sm">
          Loading archive status…
        </p>
      ) : (
        <div role="group" aria-label="Customer status" className="flex gap-2">
          <Button
            size="sm"
            aria-pressed={!archivedView}
            variant={!archivedView ? "default" : "outline"}
            onClick={() => setShowArchive(false)}
          >
            Active ({customers.length - archivedCount})
          </Button>
          <Button
            size="sm"
            aria-pressed={archivedView}
            variant={archivedView ? "default" : "outline"}
            onClick={() => setShowArchive(true)}
          >
            Archived ({archivedCount})
          </Button>
        </div>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by name or mobile number"
          className="pl-9"
        />
      </div>

      {filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {customers.length === 0
            ? "No customers yet. Add your first customer to start tracking udhaar."
            : search.trim()
              ? "No customer matches that search."
              : archivedView
                ? "No archived customers."
                : "All customers are archived."}
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {filtered.map((customer) => (
            <li key={customer.customer_id ?? undefined} className="flex items-center gap-1 pr-2">
              <Link
                to="/customer/$id"
                params={{ id: customer.customer_id ?? "" }}
                className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3 hover:bg-accent"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {customer.name}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {customer.mobile || "No mobile number"}
                  </span>
                </span>
                {amount(customer.customer_id) !== undefined ? (
                  <TallyAmount
                    paise={amount(customer.customer_id) ?? null}
                    paid={paidFor(tally.data, customer.customer_id)}
                    partial={!!tally.data?.history?.held}
                    khata={customer.balance_due}
                  />
                ) : (
                  <span
                    className={
                      (customer.balance_due ?? 0) > 0
                        ? "shrink-0 text-sm font-semibold text-foreground"
                        : "shrink-0 text-sm font-medium text-muted-foreground"
                    }
                  >
                    {formatMoney(customer.balance_due, business.currencyCode)}
                  </span>
                )}
              </Link>
              {archives.data &&
                customer.balance_due === 0 &&
                !hasTallyBalance(customer.customer_id) && (
                  <ArchiveCustomer
                    archived={archivedView}
                    compact
                    id={customer.customer_id ?? ""}
                    name={customer.name ?? ""}
                    mobile={customer.mobile ?? ""}
                  />
                )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AddCustomerDialog() {
  const business = useBusiness();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [notes, setNotes] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) {
      toast.error("Please enter the customer's name.");
      return;
    }

    setBusy(true);
    try {
      await addCustomer(business.businessId, {
        name,
        mobile,
        whatsappNumber: whatsapp,
        openingBalance: Number(openingBalance) || 0,
        notes,
      });
      toast.success("Customer added.");
      setOpen(false);
      setName("");
      setMobile("");
      setWhatsapp("");
      setOpeningBalance("0");
      setNotes("");
      await queryClient.invalidateQueries({ queryKey: ["customers", business.businessId] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard", business.businessId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add the customer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="mr-2 h-4 w-4" />
          Add customer
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add customer</DialogTitle>
          <DialogDescription>Only your shop can see this customer's records.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="customer-name">Name</Label>
            <Input
              id="customer-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Ramesh Kumar"
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="customer-mobile">Mobile</Label>
              <Input
                id="customer-mobile"
                value={mobile}
                onChange={(event) => setMobile(event.target.value)}
                placeholder="10-digit number"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="customer-whatsapp">WhatsApp number</Label>
              <Input
                id="customer-whatsapp"
                value={whatsapp}
                onChange={(event) => setWhatsapp(event.target.value)}
                placeholder="Same as mobile if blank"
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="customer-opening">Opening balance</Label>
            <Input
              id="customer-opening"
              type="number"
              step="0.01"
              value={openingBalance}
              onChange={(event) => setOpeningBalance(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Amount already owed when you start using the khata.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="customer-notes">Notes</Label>
            <Textarea
              id="customer-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Optional"
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save customer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
