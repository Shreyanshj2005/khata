import { useMemo, useState } from "react";
import { formatMoney, formatDate } from "@/lib/money";
import { tallyDifference, type TallyDues } from "@/lib/tally-due";
import type { useTallyDues } from "@/lib/use-tally-dues";

export function LastRead({ data }: { data: TallyDues }) {
  const when = new Date(data.checkedAt);
  const stale = Date.now() - when.getTime() > 180000;
  return (
    <span className="text-xs text-muted-foreground">
      {stale && (
        <span className="font-semibold text-amber-700 dark:text-amber-400">
          Last known balance ·{" "}
        </span>
      )}
      {data.company} ·{" "}
      {when.toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}{" "}
      IST
    </span>
  );
}

export function PaidCoverage({ data }: { data: TallyDues }) {
  const h = data.history;
  if (!h)
    return (
      <p className="text-xs text-muted-foreground">
        {h === null
          ? "Tally receipt history unavailable. Check the connector and retry."
          : "Update Khata Connect to v1.5 to view Tally payments."}
      </p>
    );
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>
        Tally receipts · {formatDate(h.from)} – {formatDate(data.asOf)}
      </p>
      {h.limited && <p>Only the selected period is available. Earlier receipts may be missing.</p>}
      {h.held > 0 && (
        <p className="font-medium text-amber-700 dark:text-amber-400">
          Paid totals are partial. {h.held} {h.held === 1 ? "receipt needs" : "receipts need"}{" "}
          review in this shop.
        </p>
      )}
    </div>
  );
}

export function TallyReceiptList({ data, id }: { data: TallyDues; id: string }) {
  const [shown, setShown] = useState(15);
  const rows = data.history?.customers.get(id)?.receipts || [];
  return (
    <section className="mt-3 space-y-2">
      <PaidCoverage data={data} />
      {!!rows.length && (
        <details className="rounded-lg border border-border bg-card px-3 py-2">
          <summary className="cursor-pointer py-1 text-sm font-semibold">
            Tally receipts ({rows.length})
          </summary>
          <p className="py-2 text-xs text-muted-foreground">
            These receipts can also appear in Khata payments. Each is counted once in Tally paid.
          </p>
          <ul className="divide-y divide-border">
            {rows.slice(0, shown).map((r, i) => (
              <li key={i} className="flex justify-between items-center gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block break-all font-medium">
                    {r.number ? "Receipt " + r.number : "Receipt"}
                  </span>
                  <span className="block text-xs text-muted-foreground">{formatDate(r.date)}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {formatMoney(r.amount / 100)}
                </span>
              </li>
            ))}
          </ul>
          {rows.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + 25)}
              className="w-full py-2 text-sm font-medium text-primary underline underline-offset-4"
            >
              Show more receipts
            </button>
          )}
        </details>
      )}
    </section>
  );
}

type CustomerNames = readonly { customer_id: string | null; name: string | null }[];

function DashboardReceipts({
  history,
  customers,
}: {
  history: NonNullable<TallyDues["history"]>;
  customers: CustomerNames;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(10);
  const rows = useMemo(() => {
    const names = new Map(customers.map((c) => [c.customer_id, c.name]));
    return Array.from(history.customers, ([id, customer]) =>
      customer.receipts.map((r) => ({ ...r, name: names.get(id) || "Linked customer" })),
    )
      .flat()
      .sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
  }, [customers, history]);
  if (!rows.length) return null;
  const search = query
    .trim()
    .toLowerCase()
    .replace(
      /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/,
      (_, d, m, y) => y + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0"),
    );
  const matches = search
    ? rows.filter((r) =>
        [r.name, r.number, r.date, (r.amount / 100).toFixed(2)].some((s) =>
          s.toLowerCase().includes(search),
        ),
      )
    : rows;
  return (
    <details className="rounded-lg border border-border bg-card p-3">
      <summary className="cursor-pointer text-sm font-semibold">
        Verified Tally payments ({rows.length} customer credits)
      </summary>
      <p className="my-2 text-xs text-muted-foreground">
        Includes advances, split payments and receipts without a bill. A payment here does not
        confirm a Khata bill is settled.
      </p>
      <input
        type="search"
        aria-label="Search Tally receipts"
        placeholder="Customer, receipt number, DD/MM/YYYY or amount"
        className="w-full rounded-md border bg-background px-3 py-2 text-sm"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setLimit(10);
        }}
      />
      {!matches.length && (
        <p role="status" className="py-3 text-sm">
          No matching payments in this period.
        </p>
      )}
      <ul className="divide-y divide-border">
        {matches.slice(0, limit).map((r, i) => (
          <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="min-w-0 break-words">
              <span className="block font-medium">{r.name}</span>
              <span className="text-xs text-muted-foreground">
                {formatDate(r.date)} · Receipt {r.number || "(unnumbered)"}
              </span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums">
              {formatMoney(r.amount / 100)}
            </span>
          </li>
        ))}
      </ul>
      {matches.length > limit && (
        <button
          type="button"
          className="w-full py-2 text-sm font-medium text-primary underline"
          onClick={() => setLimit((n) => n + 25)}
        >
          Show more payments
        </button>
      )}
    </details>
  );
}

export function TallyOverview({
  data,
  failed,
  customers,
}: ReturnType<typeof useTallyDues> & { customers?: CustomerNames }) {
  if (!data)
    return failed ? (
      <p role="status" className="text-sm text-muted-foreground">
        Tally balances unavailable. Showing Khata records.
      </p>
    ) : null;
  const available = data.balances.size - data.unavailable;
  const skipped = data.unavailable + data.unlinked;
  return (
    <section
      className="rounded-xl border border-primary/25 bg-primary/5 p-4 space-y-2"
      aria-label="Tally customer balances"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xs font-medium uppercase tracking-wide text-primary">
            Tally due · linked customers
          </h2>
          <p className="text-2xl font-semibold tabular-nums">
            {available ? formatMoney(data.duePaise / 100) : "Unavailable"}
          </p>
          {available > 0 && (
            <p className="text-xs text-muted-foreground">
              {data.owing} with dues · {available} balances checked
            </p>
          )}
        </div>
        {data.history && (
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-primary">
              {data.history.held ? "Verified Tally paid" : "Tally paid"}
            </div>
            <p className="text-2xl font-semibold tabular-nums">
              {(data.history.held && !data.history.paid) || !data.balances.size
                ? "Unavailable"
                : formatMoney(data.history.paid / 100)}
            </p>
          </div>
        )}
        {data.creditPaise > 0 && (
          <div>
            <div className="text-xs text-muted-foreground">Customer advances</div>
            <p className="font-semibold tabular-nums">{formatMoney(data.creditPaise / 100)}</p>
          </div>
        )}
      </div>
      <PaidCoverage data={data} />
      {data.history && customers && (
        <DashboardReceipts history={data.history} customers={customers} />
      )}
      <LastRead data={data} />
      {failed && (
        <p role="status" className="text-xs">
          Refresh failed. These are the last saved amounts.
        </p>
      )}
      {skipped > 0 && (
        <p className="text-xs font-medium">
          {skipped} ledger{skipped === 1 ? "" : "s"} excluded. Check the connector for details.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Tally already includes earlier balances and receipts. Compare with Khata, without adding the
        totals.
      </p>
    </section>
  );
}
export function TallyAmount({
  paise,
  khata,
  large = false,
  paid,
  partial = false,
}: {
  paise: number | null;
  khata: number | null;
  large?: boolean;
  paid?: number | null;
  partial?: boolean;
}) {
  const diff = paise !== null && tallyDifference(paise, khata);
  return (
    <span
      className={
        "flex shrink-0 flex-wrap justify-end text-right tabular-nums " +
        (large ? "gap-x-6 gap-y-2" : "flex-col gap-1 sm:flex-row sm:gap-6")
      }
    >
      {paid !== undefined && (
        <span className="block">
          <span className="block text-xs font-medium text-muted-foreground">
            {partial ? "Verified paid" : "Tally paid"}
          </span>
          <span
            className={
              large
                ? "block text-2xl font-semibold text-primary"
                : "block text-sm font-semibold text-primary"
            }
          >
            {paid === null ? "Unavailable" : formatMoney(paid / 100)}
          </span>
        </span>
      )}
      <span className="block">
        <span className="block text-xs font-medium text-muted-foreground">
          {paise !== null && paise < 0 ? "Tally advance" : "Tally due"}
        </span>
        <span className={large ? "block text-2xl font-semibold" : "block text-sm font-semibold"}>
          {paise === null ? "Unavailable" : formatMoney(Math.abs(paise) / 100)}
        </span>
        {(diff || paise === null || large) && (
          <span className="block text-xs text-muted-foreground">
            Khata · {khata === null ? "Unavailable" : formatMoney(khata)}
          </span>
        )}
      </span>
    </span>
  );
}
