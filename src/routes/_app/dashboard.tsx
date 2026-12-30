import { useTallyDues } from "@/lib/use-tally-dues";
import { TallyOverview } from "@/components/tally-dues";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  CheckCircle2,
  MessageCircle,
  AlertTriangle,
  CalendarClock,
  HandCoins,
  Users,
} from "lucide-react";

import { BillReport } from "@/components/bill-report";
import { useBusiness } from "@/lib/business-context";
import { formatMoney } from "@/lib/money";
import {
  customersQueryOptions,
  dashboardQueryOptions,
  whatsappStatusQueryOptions,
} from "@/lib/queries";

export const Route = createFileRoute("/_app/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard · Digital Udhaar Khata" },
      {
        name: "description",
        content: "See your shop's total outstanding credit, overdue amounts, and bills due today.",
      },
      { property: "og:title", content: "Dashboard · Digital Udhaar Khata" },
      {
        property: "og:description",
        content: "See your shop's total outstanding credit, overdue amounts, and bills due today.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: DashboardPage,
});

function DashboardPage() {
  const business = useBusiness();
  const { data: summary } = useSuspenseQuery(dashboardQueryOptions(business.businessId));
  const { data: customers } = useSuspenseQuery(customersQueryOptions(business.businessId));

  const tally = useTallyDues();
  const wa = useQuery(whatsappStatusQueryOptions(business.businessId));
  const connected = wa.data?.connection_state === "connected";
  const topBalances = customers.filter((customer) => (customer.balance_due ?? 0) > 0).slice(0, 6);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Overview</h1>
        <p className="text-sm text-muted-foreground">Where your shop's credit stands right now.</p>
      </div>

      <Link
        to="/reminders"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3 text-sm"
      >
        <span className="flex items-center gap-2 font-medium">
          {connected ? (
            <CheckCircle2 className="size-5 text-emerald-600" />
          ) : (
            <MessageCircle className="size-5" />
          )}
          {wa.isError
            ? "Check WhatsApp status"
            : wa.isPending
              ? "Checking WhatsApp…"
              : connected
                ? "WhatsApp connected" +
                  (wa.data?.connected_phone_number ? " · +" + wa.data.connected_phone_number : "")
                : wa.data?.connection_state === "disabled"
                  ? "WhatsApp paused"
                  : wa.data?.connection_state === "setup_required"
                    ? "Check WhatsApp connection"
                    : "Connect WhatsApp"}
        </span>
        <span className="text-xs text-primary">
          {connected && !wa.isError
            ? wa.data?.template_status === "PENDING"
              ? "Template in review"
              : wa.data?.reminders_enabled && wa.data?.template_status === "APPROVED"
                ? "Reminders on"
                : "Reminders off"
            : "Open Reminders →"}
        </span>
      </Link>
      <TallyOverview {...tally} customers={customers} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={tally.data ? "Khata outstanding" : "Total outstanding"}
          value={formatMoney(summary?.total_pending, business.currencyCode)}
          icon={HandCoins}
          tone="primary"
        />
        <StatCard
          label="Overdue"
          value={formatMoney(summary?.overdue_amount, business.currencyCode)}
          hint={`${summary?.overdue_count ?? 0} bill${summary?.overdue_count === 1 ? "" : "s"}`}
          icon={AlertTriangle}
          tone="destructive"
        />
        <StatCard
          label="Due today"
          value={formatMoney(summary?.due_today_amount, business.currencyCode)}
          hint={`${summary?.due_today_count ?? 0} bill${summary?.due_today_count === 1 ? "" : "s"}`}
          icon={CalendarClock}
          tone="warning"
        />
        <StatCard
          label="Customers"
          value={String(summary?.customer_count ?? 0)}
          hint={`${summary?.bill_count ?? 0} bills recorded`}
          icon={Users}
          tone="muted"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Total credit given
          </p>
          <p className="mt-1 text-lg font-semibold text-foreground">
            {formatMoney(summary?.total_credit, business.currencyCode)}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {tally.data ? "Khata payments" : "Total received"}
          </p>
          <p className="mt-1 text-lg font-semibold text-foreground">
            {formatMoney(summary?.total_received, business.currencyCode)}
          </p>
        </div>
      </div>

      <BillReport />

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">
            {tally.data ? "Largest Khata balances" : "Largest balances"}
          </h2>
          <Link
            to="/customers"
            className="text-sm font-medium text-primary underline underline-offset-4"
          >
            All customers
          </Link>
        </div>

        {topBalances.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {tally.data
              ? "No outstanding balances in Khata records. See Customers for Tally balances."
              : "No one owes money right now. Add a customer to start your khata."}
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {topBalances.map((customer) => (
              <li key={customer.customer_id ?? undefined}>
                <Link
                  to="/customer/$id"
                  params={{ id: customer.customer_id ?? "" }}
                  className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-accent"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {customer.name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {customer.mobile || "No mobile number"}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold text-foreground">
                    {formatMoney(customer.balance_due, business.currencyCode)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: typeof Users;
  tone: "primary" | "destructive" | "warning" | "muted";
}) {
  const toneClass = {
    primary: "bg-primary/10 text-primary",
    destructive: "bg-destructive/10 text-destructive",
    warning: "bg-warning/15 text-warning-foreground",
    muted: "bg-muted text-muted-foreground",
  }[tone];

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${toneClass}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-2 text-xl font-semibold text-foreground">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
