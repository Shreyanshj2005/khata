import { readPaid } from "./paid.mjs";
import { readDueSnapshot, paidFor } from "../src/lib/tally-due.ts";
import { debtorCollection, debtors, importLedgers } from "./ledgers.mjs";
import { post } from "./tally.mjs";

// Read the ledger balance as of today independently of the voucher start date.
// Only link an accepted debtor to its own shop's customer ID.
export async function syncDebtors(cfg, store, asOf, send = post) {
  const checkedAt = new Date().toISOString();
  const rows = debtors(await send(cfg, debtorCollection(cfg, asOf)));
  const result = await importLedgers(cfg, store, rows);
  const entries = [],
    lines = [];
  const money = new Intl.NumberFormat("en-IN", { currency: "INR", style: "currency" });
  for (const row of rows) {
    const link = result.allowed.get(row.name.trim().toLowerCase());
    if (!link) continue;
    const amount = row.closingPaise ?? null;
    entries.push([link.id, amount]);
    lines.push({
      name: row.name,
      label:
        amount === null
          ? "Balance unavailable"
          : (amount < 0 ? "Advance " : amount === 0 ? "Settled " : "Due ") +
            money.format(Math.abs(amount) / 100),
    });
  }
  const verified = new Map();
  let history = null;
  if (entries.length) {
    try {
      history = await readPaid(cfg, result.allowed, asOf, send, (guid, row) =>
        verified.set(guid, row),
      );
      if (history.held)
        result.issues.push(
          history.held +
            " receipt vouchers excluded from paid totals. Check cash/bank ledgers, amounts and customer matches.",
        );
      if (history.limited)
        result.issues.push(
          "Books start date unavailable. Paid totals cover the selected date range only.",
        );
    } catch {
      result.issues.push(
        "Receipt history unavailable. Paid amounts are unknown. Check Tally and retry.",
      );
    }
  }
  const doc = {
    history,
    business: cfg.business,
    company: cfg.company,
    checkedAt,
    asOf,
    entries,
    unlinked: rows.length - entries.length,
  };
  const detail = JSON.stringify(doc);
  const summary = readDueSnapshot(detail, cfg.business);
  for (const [i, row] of lines.entries()) {
    const paid = paidFor(summary, entries[i][0]);
    row.paid =
      paid === null
        ? "Paid unavailable"
        : (history?.held ? "Verified paid " : "Paid ") + money.format(paid / 100);
  }
  const available = entries.length - summary.unavailable;
  if (summary.unavailable)
    result.issues.push(
      summary.unavailable + " linked ledgers missing a readable closing balance. Check Tally.",
    );
  if (!rows.length)
    result.issues.push("No Sundry Debtor ledgers returned. Check the company and group.");
  // A successful empty response is possible while Tally is reloading.
  // Never replace the last useful observation with an unreadable export.
  // A parsed zero is an available balance, including a fully settled shop.
  const usable = available > 0 || !!history?.rows.length;
  let saved = false;
  if (!usable && !cfg.preview)
    result.issues.unshift(
      "No verified balances or receipts. Previous web results kept. Check the company and last sync time.",
    );
  if (!cfg.preview && usable) {
    if (entries.some(([id]) => id.startsWith("preview:"))) throw Error("Invalid live mapping");
    try {
      await store.saveDues(detail, checkedAt);
      saved = true;
    } catch {
      result.issues.push(
        "Could not save Tally balances. Check the shop, journal access and connection. The web amount may be older.",
      );
    }
  }
  // Never report a successful history sync if publishing failed.
  result.receiptIndex = history && (saved || cfg.preview) ? verified : new Map();
  result.dues = {
    asOf,
    lines,
    paid: history
      ? (history.held && !summary.history.paid
          ? "Paid unverified"
          : (history.held ? "Verified receipts " : "Tally paid ") +
            money.format(summary.history.paid / 100)) +
        " · " +
        history.from +
        " to " +
        asOf +
        (history.limited ? " · selected period only" : "") +
        (history.held ? " · " + history.held + " held for review" : "")
      : "Paid totals unavailable",
    title: cfg.preview
      ? "Tally due preview"
      : saved
        ? "Tally balances saved"
        : usable
          ? "Tally balances not saved"
          : "No usable data · previous web results kept",
    summary: available
      ? [
          summary.owing + " with dues",
          money.format(summary.duePaise / 100) + " due",
          money.format(summary.creditPaise / 100) + " in advances",
        ].join(" · ")
      : "No verified balances",
    coverage: available + " of " + rows.length + " debtor balances available",
  };
  return result;
}
