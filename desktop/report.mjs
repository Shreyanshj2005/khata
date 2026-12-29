// No customer names, amounts or bill numbers in the shared status summary.
export function paymentReport(receipts, preview, localDetails = false) {
  const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
  const historyLabel = preview ? "History ready" : "History saved";
  const counts = new Map();
  for (const row of receipts) counts.set(row.status, (counts.get(row.status) || 0) + 1);
  const summary = [
    "Receipts read: " + receipts.length,
    historyLabel + ": " + receipts.filter((r) => r.history).length,
    "History only: " + (counts.get("history") || 0),
    (preview ? "Bill ready: " : "Bill posted: ") +
      (counts.get(preview ? "ready" : "imported") || 0),
    "Already on bill: " + (counts.get("matched") || 0),
    "Review: " + (counts.get("review") || 0),
    ...(counts.has("pending") ? ["Pending: " + counts.get("pending")] : []),
    ...(counts.has("skipped") ? ["Skipped: " + counts.get("skipped")] : []),
  ].join(" · ");
  const lines = [...receipts]
    .sort(
      (a, b) =>
        Number(b.status === "review") - Number(a.status === "review") ||
        b.date.localeCompare(a.date),
    )
    .map((r) =>
      (
        "Receipt " +
        r.number +
        " · " +
        (r.date || "date missing") +
        (r.ref ? " · Bill " + r.ref : "") +
        "\n" +
        (r.status === "history" ? historyLabel.toUpperCase() : r.status.toUpperCase()) +
        " — " +
        r.reason +
        (r.history && r.status !== "history" ? " · " + historyLabel : "") +
        (localDetails && r.history
          ? " · " +
            r.history
              .map((c) => (c.name || "Customer") + " " + money.format(c.paise / 100))
              .join(", ")
          : "")
      ).replace(/[\r\t]/g, " "),
    );
  return { summary, lines };
}

// Show grouped causes independently of the 100-line sample. This panel stays on the PC.
export function diagnosis(result, ledgers, vouchers) {
  const counts = new Map();
  const note = (s) => counts.set(s, (counts.get(s) || 0) + 1);
  for (const row of vouchers) {
    if (row.type !== "Sales") continue;
    const reason = result.sales.get(JSON.stringify([row.number, row.date]));
    if (!reason?.startsWith("REVIEW")) continue;
    if (reason.includes("no ledger lines"))
      note("Sales without ledger lines. Check Tally XML access.");
    else if (reason.includes("New Ref") && !row.valid)
      note(
        "Sales without one New Ref. Check bill-wise details. Cash sales may have no outstanding bill.",
      );
    else if (reason.includes("number exists"))
      note("Sales already using a Khata bill number. Compare the original bills.");
    else if (reason.includes("duplicate voucher")) note("Duplicate sales voucher number or GUID.");
    else if (reason.includes("Sundry Debtor") || reason.includes("Khata profile"))
      note("Sales without one linked customer. Check Sundry Debtors and duplicate names.");
    else if (reason.includes("customer ledger"))
      note("Sales without one identifiable party ledger.");
    else if (reason.includes("voucher date")) note("Sales with unrecognised voucher dates.");
    else note("Other sales issues. Search a voucher below for the reason.");
  }
  for (const receipt of result.receipts) {
    if (receipt.status !== "review") continue;
    const reason = receipt.reason;
    if (reason.includes("map ledger"))
      note("Receipts with an unmapped cash or bank ledger. Check its exact name below.");
    else if (reason.includes("Agst Ref"))
      note("Receipts without one Agst Ref. Check the original allocation.");
    else if (reason.includes("not found")) note("Receipts missing a bill. Check the start date.");
    else if (reason.includes("blocked")) note("Receipts waiting for a blocked sale.");
    else note("Other receipt issues. Check Payment check below.");
  }
  const lines = [];
  if (!ledgers.allowed.size && vouchers.length)
    lines.push("No linked debtors found. Check the company and Sundry Debtors group.");
  if (!result.receipts.length)
    lines.push(
      "No standard Receipt vouchers in this export. Check the period and Receipt Register.",
    );
  if (ledgers.issues.length)
    lines.push(ledgers.issues.length + " customer ledger issues. See details below.");
  for (const [label, n] of [...counts].sort((a, b) => b[1] - a[1])) lines.push(n + " × " + label);
  return lines.length ? "Sync diagnosis\n" + lines.join("\n") : "";
}
