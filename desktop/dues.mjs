import { readDueSnapshot } from "../src/lib/tally-due.ts";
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
  const doc = {
    business: cfg.business,
    company: cfg.company,
    checkedAt,
    asOf,
    entries,
    unlinked: rows.length - entries.length,
  };
  const detail = JSON.stringify(doc);
  const summary = readDueSnapshot(detail, cfg.business);
  const available = entries.length - summary.unavailable;
  if (summary.unavailable)
    result.issues.push(
      summary.unavailable + " linked ledgers missing a readable closing balance. Check Tally.",
    );
  if (!rows.length)
    result.issues.push("No Sundry Debtor ledgers returned. Check the company and group.");
  let saved = false;
  if (!cfg.preview) {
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
  result.dues = {
    asOf,
    lines,
    title: cfg.preview
      ? "Tally due preview"
      : saved
        ? "Tally balances saved"
        : "Tally balances not saved",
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
