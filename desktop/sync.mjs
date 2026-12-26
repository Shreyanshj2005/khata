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
export async function sync(cfg, store, remote, send, allowed) {
  const { customers, bills, payments, journal } = await store.snapshot();
  if (cfg.preview && allowed)
    for (const row of allowed.values()) if (row.id.startsWith("preview:")) customers.push(row);
  const issues = [],
    plans = [],
    done = [];
  const names = group(customers, (c) => c.name),
    ids = new Map(customers.map((c) => [c.id, c.name]));
  const byNumber = group(bills, (b) => b.bill_number);
  const seen = new Map(journal.map((r) => [r.doc_key, r]));
  const imported = new Set(
    journal
      .filter((r) => r.doc_key.startsWith("in:"))
      .map((r) => requestId(cfg.business, r.doc_key)),
  );
  const remoteIds = group(remote, (r) => r.marker || r.remote);
  const numbers = group(remote, (r) => r.type + ":" + r.number);
  const linked = new Map();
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
    if (!r.active && seen.has("in:" + r.type + ":" + r.guid))
      issues.push("Cancelled in Tally " + r.number);
    if (r.marker || !r.active || r.date < cfg.from) continue;
    if (r.remote && (billMap.has(r.remote) || paymentIds.has(r.remote))) continue;
    const label = "Import " + r.type + " " + r.number;
    if (
      !r.valid ||
      (allowed && allowed.get(norm(r.party))?.id !== names(r.party)[0]?.id) ||
      names(r.party).length !== 1 ||
      numbers(r.type + ":" + r.number).length !== 1
    ) {
      issues.push(
        label +
          " " +
          (r.reason ||
            (!r.valid
              ? "check voucher and bill reference"
              : numbers(r.type + ":" + r.number).length !== 1
                ? "duplicate voucher number"
                : "check customer ledger and debtor mapping")),
      );
      continue;
    }
    const key = "in:" + r.type + ":" + r.guid,
      request = requestId(cfg.business, key),
      customer = names(r.party)[0].id;
    const signature = hash(JSON.stringify([r.number, r.date, r.amount, customer, r.ref, r.ledger]));
    const existing = added.get(norm(r.ref)) || byNumber(r.ref);
    const sale = r.type === "Sales";
    const found = sale
      ? existing.find((b) => b.request_key === request)
      : payments.find((p) => p.request_key === request);
    if (found) {
      if (!seen.has(key) || seen.get(key).signature !== signature) {
        issues.push(label + " changed");
        continue;
      }
      if (seen.get(key).state !== "done" && !cfg.preview)
        await store.finish(key, "done", "Reconciled");
      if (sale) linked.set(found.id, true);
      continue;
    }
    if (seen.get(key)?.state === "done") {
      issues.push(label + " missing in Khata");
      continue;
    }
    if (!cfg.pull) continue;
    if (sale && existing.length) {
      issues.push(label + " number exists in Khata");
      continue;
    }
    if (!sale) {
      if (
        existing.length !== 1 ||
        existing[0].customer_id !== customer ||
        !r.ledger ||
        ![norm(cash), norm(bank)].includes(norm(r.ledger))
      ) {
        issues.push(
          label +
            (existing.length !== 1
              ? " needs one Khata bill matching " + r.ref + ". Check sync start date."
              : existing[0].customer_id !== customer
                ? " bill belongs to another customer"
                : " map ledger " + r.ledger + " in Cash or Bank settings"),
        );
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
        issues.push(label + " possible duplicate receipt");
        continue;
      }
    }
    let created;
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
    if (sale && ((saved && created) || (cfg.preview && plans.includes(label))))
      added.set(norm(r.number), [{ id: created || "preview:" + r.guid, customer_id: customer }]);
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
  return { issues, plans, done };
}
