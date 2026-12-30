import { createHash } from "node:crypto";
import { voucher, confirmed } from "./tally.mjs";
const hash = (s) => createHash("sha256").update(s).digest("hex");
function requestId(business, key) {
  const h = hash(business + "|" + key);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "5" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}
const norm = (s) =>
  String(s || "")
    .trim()
    .toLowerCase();
const group = (items, key) => {
  const map = new Map();
  for (const item of items) {
    const k = norm(key(item));
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(item);
  }
  return (k) => map.get(norm(k)) || [];
};
export async function sync(cfg, store, remote, send, allowed, receiptIndex) {
  const { customers, bills, payments, journal } = await store.snapshot();
  if (cfg.preview && allowed)
    for (const row of allowed.values()) if (row.id.startsWith("preview:")) customers.push(row);
  const issues = [],
    plans = [],
    done = [];
  const names = group(customers, (c) => c.name),
    ids = new Map(customers.map((c) => [c.id, c.name]));
  // A just-imported customer may not yet appear in the customer list.
  // Use the verified shop link for display only, never for bill matching.
  const historyNames = new Map(Array.from(allowed?.values() ?? [], (c) => [c.id, c.name]));
  const byNumber = group(bills, (b) => b.bill_number);
  const seen = new Map(journal.map((r) => [r.doc_key, r]));
  const receiptKeys = group(
    journal.filter((r) => r.doc_key.startsWith("in:Receipt:")),
    (r) => r.doc_key.slice("in:Receipt:".length),
  );
  const imported = new Set(
    journal
      .filter((r) => r.doc_key.startsWith("in:"))
      .map((r) => requestId(cfg.business, r.doc_key)),
  );
  const remoteIds = group(remote, (r) => r.marker || r.remote);
  const numbers = group(remote, (r) => r.type + ":" + r.number);
  const linked = new Map();
  const receipts = [];
  const byGuid = group(remote, (r) => r.guid);
  const saleRefs = group(
    remote.filter((r) => r.type === "Sales" && r.active),
    (r) => r.ref,
  );
  const saleReasons = new Map();
  const sales = new Map();
  // Separate New Ref values are allowed only for a verified imported sale in
  // the current Tally response. Never treat them as arbitrary Khata bill IDs.
  const verifiedSales = new Map();
  const relatedSales = (key, party) => saleRefs(key).filter((s) => norm(s.party) === norm(party));
  const currentKeys = new Set(remote.map((r) => "in:" + r.type + ":" + r.guid));
  for (const key of seen.keys())
    if (key.startsWith("in:") && !currentKeys.has(key)) issues.push("Missing Tally voucher " + key);
  const paymentIds = new Set(payments.map((p) => p.id));
  const input = [...remote].sort(
    (a, b) => Number(a.type === "Receipt") - Number(b.type === "Receipt"),
  );
  const added = new Map();
  const refBills = group(
    remote.filter((r) => r.type === "Receipt"),
    (r) => r.ref,
  );

  const cash = cfg.cash,
    bank = cfg.bank;
  async function perform(key, signature, label, action, isImport) {
    const old = seen.get(key);
    if (old && old.signature !== signature) {
      issues.push(label + " changed");
      return false;
    }
    if (old?.state === "done") return true;
    if (old && (!isImport || old.state === "review")) {
      issues.push(label + " unconfirmed");
      return false;
    }
    if (cfg.preview) {
      plans.push(label);
      return false;
    }
    if (done.length >= 25) {
      plans.push(label);
      return false;
    }
    if (!old && !(await store.reserve(key, signature))) return false;
    try {
      await action();
      await store.finish(key, "done", "");
      done.push(label);
      return true;
    } catch (e) {
      await store.finish(key, "review", String(e.message).slice(0, 180));
      issues.push(label + " " + e.message);
      return false;
    }
  }
  const billMap = new Map();
  for (const b of bills) {
    const party = ids.get(b.customer_id);
    if (
      !party ||
      (allowed && allowed.get(norm(party))?.id !== b.customer_id) ||
      names(party).length !== 1 ||
      byNumber(b.bill_number).length !== 1
    ) {
      issues.push("Ambiguous customer or bill " + b.bill_number);
      continue;
    }
    billMap.set(b.id, {
      id: b.id,
      party,
      number: b.bill_number,
      date: b.bill_date,
      amount: Number(b.total_amount),
      description: b.description || "",
      customer: b.customer_id,
    });
  }
  async function outward(b, p) {
    const id = p?.id || b.id,
      type = p ? "Receipt" : "Sales",
      number = p ? "R-" + id.slice(0, 12) : b.number;
    const key = "out:" + id,
      label = "Export " + type + " " + number;
    const body = voucher(cfg, b, p),
      sig = hash(body);
    const existing = remoteIds(id);
    if (existing.length) {
      const r = existing[0];
      if (
        existing.length !== 1 ||
        !r.active ||
        r.type !== type ||
        r.date !== (p?.date || b.date) ||
        r.amount !== (p?.amount || b.amount) ||
        norm(r.party) !== norm(b.party) ||
        r.ref !== b.number ||
        !r.valid ||
        (seen.get(key)?.signature && seen.get(key).signature !== sig)
      ) {
        issues.push(label + " conflict");
        return false;
      }
      if (!cfg.preview && seen.get(key) && seen.get(key).state !== "done")
        await store.finish(key, "done", "Reconciled");
      return true;
    }
    if (numbers(type + ":" + number).length) {
      issues.push(label + " number exists in Tally");
      return false;
    }
    if (seen.get(key)?.state === "done") {
      issues.push(label + " missing in Tally");
      return false;
    }
    return perform(
      key,
      sig,
      label,
      async () => {
        if (!confirmed(await send(body))) throw Error("Check Tally import log before retry");
      },
      false,
    );
  }
  for (const r of input) {
    const sale = r.type === "Sales";
    const label = "Import " + r.type + " " + (r.number || "(unnumbered)");
    const candidate = !sale && r.active && receiptIndex?.get(norm(r.guid));
    const verified =
      candidate &&
      r.date === candidate.date &&
      String(r.number ?? "").trim() === candidate.number &&
      r.fingerprint === candidate.fingerprint &&
      byGuid(r.guid).length === 1
        ? candidate
        : null;
    const record = (status, reason) => {
      if (!sale)
        receipts.push({
          number: r.number || "(unnumbered)",
          date: r.date,
          ref: status === "history" ? "" : r.ref || "",
          ...(verified && {
            history: Array.from(verified.credits, ([id, paise]) => ({
              name: ids.get(id) ?? historyNames.get(id),
              paise,
            })),
          }),
          status,
          reason,
        });
      else {
        if (status === "review" || status === "pending") saleReasons.set(r, reason);
        sales.set(JSON.stringify([r.number, r.date]), status.toUpperCase() + " — " + reason);
      }
    };
    const review = (reason) => {
      issues.push(label + " " + reason);
      record("review", reason);
    };
    if (!r.active && seen.has("in:" + r.type + ":" + r.guid)) {
      review("cancelled, optional or deleted in Tally after import");
      continue;
    }
    if (!r.active || (r.dateOK !== false && r.date < cfg.from)) {
      record(
        "skipped",
        !r.active ? "cancelled, optional or deleted" : "before the sync start date",
      );
      continue;
    }
    if (r.marker || (r.remote && (billMap.has(r.remote) || paymentIds.has(r.remote)))) {
      record("skipped", "has a Khata export marker");
      continue;
    }
    if (!sale && receiptKeys(r.guid).some((row) => row.doc_key !== "in:Receipt:" + r.guid)) {
      review("voucher GUID spelling changed after import. Check the original payment");
      continue;
    }
    if (candidate && !verified) {
      review("voucher differs between Tally reads or has a duplicate GUID. Check again");
      continue;
    }
    // A verified customer credit is independent of bill posting. It already
    // belongs to the replaceable snapshot, never reserve it or invent a bill.
    if (
      !r.valid &&
      cfg.pull &&
      r.historyReason &&
      receiptIndex &&
      !r.missingLines &&
      r.guid &&
      r.dateOK
    ) {
      if (receiptKeys(r.guid).length) {
        review("receipt changed after bill import. Reconcile the original bill");
      } else if (verified) {
        record("history", r.historyReason + " · No bill adjusted");
      } else {
        review(
          "customer payment could not be verified or saved. Check the linked debtor, cash or bank ledger and history status",
        );
      }
      continue;
    }
    if (!r.valid) {
      review(r.reason || "check voucher and bill reference");
      continue;
    }
    if (numbers(r.type + ":" + r.number).length !== 1 || byGuid(r.guid).length !== 1) {
      review("duplicate voucher number or GUID");
      continue;
    }
    if (allowed && !allowed.has(norm(r.party))) {
      review("no unique linked Sundry Debtor. Check the customer ledger and mapping");
      continue;
    }
    if (
      names(r.party).length !== 1 ||
      (allowed && allowed.get(norm(r.party))?.id !== names(r.party)[0].id)
    ) {
      review("check customer ledger. Expected one matching Khata profile");
      continue;
    }
    const key = "in:" + r.type + ":" + r.guid,
      request = requestId(cfg.business, key),
      customer = names(r.party)[0].id;
    const signature = hash(JSON.stringify([r.number, r.date, r.amount, customer, r.ref, r.ledger]));
    const getBills = (number) => added.get(norm(number)) || byNumber(number);
    let existing = getBills(sale ? r.number : r.ref);
    const alternate = sale && r.ref !== r.number;
    if (alternate) {
      if (cfg.push || !allowed) {
        review("a different New Ref needs import-only mode and verified debtor mapping");
        continue;
      }
      if (
        relatedSales(r.ref, r.party).length !== 1 ||
        (norm(r.ref) !== norm(r.number) &&
          (getBills(r.ref).length ||
            numbers("Sales:" + r.ref).length ||
            relatedSales(r.number, r.party).length))
      ) {
        review("New Ref conflicts with another bill or voucher");
        continue;
      }
    }
    const found = sale
      ? existing.find((b) => b.request_key === request)
      : payments.find((p) => p.request_key === request);
    if (found) {
      if (!seen.has(key) || seen.get(key).signature !== signature) {
        review("changed since import");
        continue;
      }
      if (seen.get(key).state !== "done" && !cfg.preview)
        await store.finish(key, "done", "Reconciled");
      if (sale) {
        if (found.customer_id !== customer || existing.length !== 1) {
          review("stored bill customer or number differs from the linked sale");
          continue;
        }
        linked.set(found.id, true);
        verifiedSales.set(r, found);
        record("matched", "already in Khata");
      } else record("matched", "already in Khata");
      continue;
    }
    if (seen.get(key)?.state === "done") {
      review("missing in Khata after a previous import");
      continue;
    }
    if (!cfg.pull) {
      record("skipped", "import disabled");
      continue;
    }
    if (sale && existing.length) {
      review("number exists in Khata");
      continue;
    }
    if (!sale) {
      const candidates = relatedSales(r.ref, r.party);
      const source = candidates[0];
      if (
        candidates.length > 1 ||
        numbers("Sales:" + r.ref).some(
          (s) =>
            s.active && s.valid && norm(s.party) === norm(r.party) && norm(s.ref) !== norm(r.ref),
        )
      ) {
        review("bill reference does not identify one sales voucher for this customer");
        continue;
      }
      if (source && norm(source.number) !== norm(r.ref)) {
        if (existing.length || numbers("Sales:" + r.ref).length) {
          review("bill reference does not identify one sales voucher with the same number");
          continue;
        }
        const verified = verifiedSales.get(source);
        existing = verified ? [verified] : [];
      }
      if (!existing.length) {
        const related =
          candidates[0] || numbers("Sales:" + r.ref).find((s) => norm(s.party) === norm(r.party));
        const why = saleReasons.get(related);
        if (related && plans.includes("Import Sales " + related.number)) {
          record("pending", "waiting for the sales bill in a later batch");
          continue;
        }
        review(
          why
            ? "sales bill " + r.ref + " is blocked. " + why
            : "bill " +
                r.ref +
                " not found in Khata. Check the company, bill date and sync start date",
        );
        continue;
      }
      if (existing.length !== 1 || existing[0].customer_id !== customer) {
        review(
          existing.length !== 1
            ? "multiple Khata bills match this reference"
            : "bill belongs to another customer",
        );
        continue;
      }
      if (!r.ledger || ![norm(cash), norm(bank)].includes(norm(r.ledger))) {
        review("map ledger " + (r.ledger || "(missing)") + " in Cash or Bank settings");
        continue;
      }
      if (
        payments.some(
          (p) =>
            p.bill_id === existing[0].id &&
            Number(p.amount) === r.amount &&
            p.date === r.date &&
            !imported.has(p.request_key),
        )
      ) {
        review("possible duplicate receipt");
        continue;
      }
    }
    let created;
    const problemCount = issues.length,
      planCount = plans.length;
    const saved = await perform(
      key,
      signature,
      label,
      async () => {
        created = await store.inbound(
          { ...r, creditDays: allowed?.get(norm(r.party))?.days },
          customer,
          existing[0]?.id,
          request,
        );
      },
      true,
    );
    if (issues.length > problemCount) record("review", issues.at(-1).slice(label.length + 1));
    else if (saved) record("imported", "saved in Khata this check");
    else if (cfg.preview && plans.length > planCount)
      record("ready", "eligible in preview. No records saved");
    else
      record(
        "pending",
        plans.length > planCount ? "waiting for next batch" : "waiting for another sync",
      );
    if (sale && ((saved && created) || (cfg.preview && plans.length > planCount))) {
      const item = { id: created || "preview:" + r.guid, customer_id: customer };
      added.set(norm(r.number), [item]);
      verifiedSales.set(r, item);
    }
  }
  if (cfg.push) {
    for (const b of bills) {
      const item = billMap.get(b.id);
      if (
        !item ||
        imported.has(b.request_key) ||
        b.bill_date < cfg.from ||
        b.notes === "Imported from Tally"
      )
        continue;
      linked.set(b.id, await outward(item));
    }
    for (const p of payments) {
      if (imported.has(p.request_key) || p.date < cfg.from) continue;
      const b = billMap.get(p.bill_id);
      if (cfg.preview && b && linked.has(p.bill_id) && !linked.get(p.bill_id)) {
        plans.push("Receipt pending sale " + b.number);
        continue;
      }
      if (
        !b ||
        !linked.get(p.bill_id) ||
        !["cash", "upi", "bank_transfer"].includes(p.payment_method) ||
        p.correction_of ||
        p.amount <= 0
      ) {
        issues.push("Receipt " + p.id + " requires linked sale or ledger");
        continue;
      }
      if (
        refBills(b.number).some(
          (r) =>
            r.active &&
            r.type === "Receipt" &&
            !r.marker &&
            r.remote !== p.id &&
            r.ref === b.number &&
            r.date === p.date &&
            r.amount === Number(p.amount),
        )
      ) {
        issues.push("Receipt " + p.id + " possible duplicate");
        continue;
      }
      await outward(b, {
        ...p,
        amount: Number(p.amount),
        ledger: p.payment_method === "cash" ? cash : bank,
      });
    }
  }
  return { issues, plans, done, receipts, sales };
}
