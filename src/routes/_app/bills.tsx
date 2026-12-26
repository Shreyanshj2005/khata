import { BillPhoto } from "@/components/bill-photo";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { TallyPanel } from "@/components/tally-panel";
import { useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBusiness } from "@/lib/business-context";
import { daysOverdue, formatDate, formatMoney } from "@/lib/money";
import { billsQueryOptions, customersQueryOptions } from "@/lib/queries";

export const Route = createFileRoute("/_app/bills")({
  head: () => ({
    meta: [
      { title: "Bills · Digital Udhaar Khata" },
      {
        name: "description",
        content: "Every bill your shop has issued, with what is still outstanding.",
      },
      { property: "og:title", content: "Bills · Digital Udhaar Khata" },
      {
        property: "og:description",
        content: "Every bill your shop has issued, with what is still outstanding.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: BillsPage,
});

function BillsPage() {
  const business = useBusiness();
  const { data: bills } = useSuspenseQuery(billsQueryOptions(business.businessId));
  const { data: customers } = useSuspenseQuery(customersQueryOptions(business.businessId));

  const namesById = new Map(
    customers.map((customer) => [customer.customer_id ?? "", customer.name ?? ""]),
  );

  const unpaid = bills.filter((bill) => (bill.balance_due ?? 0) > 0);
  const overdue = unpaid.filter((bill) => {
    const days = daysOverdue(bill.due_date);
    return days !== null && days > 0;
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Bills</h1>
        <p className="text-sm text-muted-foreground">
          {bills.length} total · {unpaid.length} still outstanding · {overdue.length} overdue
        </p>
      </div>

      <TallyPanel key={business.businessId} bills={bills} customers={customers} />
      <Tabs defaultValue="outstanding">
        <TabsList>
          <TabsTrigger value="outstanding">Outstanding ({unpaid.length})</TabsTrigger>
          <TabsTrigger value="overdue">Overdue ({overdue.length})</TabsTrigger>
          <TabsTrigger value="all">All ({bills.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="outstanding" className="mt-4">
          <BillList bills={unpaid} namesById={namesById} currencyCode={business.currencyCode} />
        </TabsContent>
        <TabsContent value="overdue" className="mt-4">
          <BillList bills={overdue} namesById={namesById} currencyCode={business.currencyCode} />
        </TabsContent>
        <TabsContent value="all" className="mt-4">
          <BillList bills={bills} namesById={namesById} currencyCode={business.currencyCode} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function BillList({
  bills,
  namesById,
  currencyCode,
}: {
  bills: {
    bill_id: string | null;
    bill_number: string | null;
    customer_id: string | null;
    description: string | null;
    bill_date: string | null;
    due_date: string | null;
    total_amount: number | null;
    balance_due: number | null;
  }[];
  namesById: Map<string, string>;
  currencyCode: string;
}) {
  const [filter, setFilter] = useState("");

  const visible = bills.filter((bill) => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return true;
    const name = namesById.get(bill.customer_id ?? "") ?? "";
    return (
      (bill.bill_number ?? "").toLowerCase().includes(needle) || name.toLowerCase().includes(needle)
    );
  });

  return (
    <div className="space-y-3">
      <input
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder="Search by bill number or customer name"
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {filter ? "No matching bills." : "Nothing to show here."}
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {visible.map((bill) => {
            const days = daysOverdue(bill.due_date);
            const isOverdue = (bill.balance_due ?? 0) > 0 && days !== null && days > 0;
            return (
              <li key={bill.bill_id ?? undefined}>
                <Link
                  to="/customer/$id"
                  params={{ id: bill.customer_id ?? "" }}
                  className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-accent"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {namesById.get(bill.customer_id ?? "") || bill.bill_number}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {bill.bill_number} · {bill.description} · Due {formatDate(bill.due_date)}
                      {isOverdue ? ` · ${days} day${days === 1 ? "" : "s"} overdue` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-semibold text-foreground">
                      {formatMoney(bill.balance_due, currencyCode)}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      of {formatMoney(bill.total_amount, currencyCode)}
                    </span>
                  </span>
                </Link>
                {bill.bill_id && bill.customer_id && (
                  <BillPhoto
                    billId={bill.bill_id}
                    customerId={bill.customer_id}
                    label={[namesById.get(bill.customer_id), bill.bill_number].join(" · ")}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
