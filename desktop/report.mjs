// No customer names, amounts or bill numbers in the shared status summary.
export function paymentReport(receipts, preview) {
  const counts = new Map();
  for (const row of receipts) counts.set(row.status, (counts.get(row.status) || 0) + 1);
  const summary = [
    "Receipts read: " + receipts.length,
    (preview ? "Ready: " : "New: ") + (counts.get(preview ? "ready" : "imported") || 0),
    "Already in Khata: " + (counts.get("matched") || 0),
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
        r.status.toUpperCase() +
        " — " +
        r.reason
      ).replace(/[\r\t]/g, " "),
    );
  return { summary, lines };
}
