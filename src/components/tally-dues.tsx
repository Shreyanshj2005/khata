import { formatMoney } from "@/lib/money";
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

export function TallyOverview({ data, failed }: ReturnType<typeof useTallyDues>) {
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
        {data.creditPaise > 0 && (
          <div>
            <div className="text-xs text-muted-foreground">Customer advances</div>
            <p className="font-semibold tabular-nums">{formatMoney(data.creditPaise / 100)}</p>
          </div>
        )}
      </div>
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
}: {
  paise: number | null;
  khata: number | null;
  large?: boolean;
}) {
  const diff = paise !== null && tallyDifference(paise, khata);
  return (
    <span className="block shrink-0 text-right tabular-nums">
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
  );
}
