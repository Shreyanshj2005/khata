import { duesKey, duesSignature, readDueSnapshot } from "../src/lib/tally-due.ts";
// Release the sync loop if the network stalls, even after response headers.
// Respect upstream cancellation. Never replay a write in this transport.
export function cloudFetch(input, init = {}, timeout = 45000) {
  const signal = init.signal ?? input?.signal;
  const deadline = AbortSignal.timeout(timeout);
  return fetch(input, { ...init, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
}
async function data(query) {
  const r = await query;
  if (r.error) throw Error(r.error.message);
  return r.data;
}
export function storeFor(db, cfg) {
  const business_id = cfg.business;
  const rows = async (table, columns, order, filter = (x) => x) => {
    const all = [];
    for (;;) {
      const chunk = await data(
        filter(db.from(table).select(columns).eq("business_id", business_id))
          .order(order)
          .range(all.length, all.length + 499),
      );
      all.push(...chunk);
      if (chunk.length < 500) return all;
    }
  };
  const status = () => db.from("khata_tally_status");
  const journal = () => db.from("khata_tally_journal");
  return {
    async bind() {
      const member = await data(
        db
          .from("business_members")
          .select("member_role")
          .eq("business_id", business_id)
          .eq("user_id", (await db.auth.getUser()).data.user?.id)
          .single(),
      );
      if (!["owner", "admin"].includes(member.member_role.toLowerCase()))
        throw Error("Owner or admin required");
      const old = await data(
        status().select("company").eq("business_id", business_id).maybeSingle(),
      );
      if (old && old.company !== cfg.company)
        throw Error("Different company already linked to this shop");
      if (!old && !cfg.preview)
        await data(status().insert({ business_id, company: cfg.company, state: "offline" }));
    },
    async heartbeat(state, detail) {
      if (!cfg.preview)
        await data(
          status()
            .update({ state, detail: detail.slice(0, 400), checked_at: new Date().toISOString() })
            .eq("business_id", business_id)
            .eq("company", cfg.company)
            .select("business_id")
            .single(),
        );
    },
    customerLinks: () =>
      rows(
        "khata_tally_customers",
        "customer_id,guid,ledger_name,source_mobile,address,gstin,credit_days",
        "guid",
      ),
    importCustomers: (p_rows) =>
      data(
        db.rpc("import_tally_customers", {
          p_business_id: business_id,
          p_company: cfg.company,
          p_preview: cfg.preview,
          p_rows,
        }),
      ),
    async snapshot() {
      const [customers, bills, payments, journal] = await Promise.all([
        rows("customers", "id,name", "id"),
        rows(
          "bills",
          "id,customer_id,bill_number,bill_date,description,total_amount,request_key,notes",
          "id",
        ),
        rows(
          "payments",
          "id,bill_id,amount,paid_at,payment_method,request_key,correction_of",
          "id",
          (q) => q.gte("paid_at", cfg.from + "T00:00:00+05:30"),
        ),
        rows("khata_tally_journal", "doc_key,signature,state", "doc_key"),
      ]);
      return {
        customers,
        bills,
        payments: payments.map((p) => ({
          ...p,
          date: new Date(Date.parse(p.paid_at) + 19800000).toISOString().slice(0, 10),
        })),
        journal,
      };
    },
    async saveDues(detail, checkedAt) {
      if (cfg.preview) throw Error("Preview must not publish balances");
      const snapshot = readDueSnapshot(detail, business_id, true);
      if (snapshot.company !== cfg.company || checkedAt !== snapshot.checkedAt)
        throw Error("Tally balance scope mismatch");
      // Reserved key outside the in:/out: voucher namespace. Replace the
      // whole observation in one write. Never append balances to the ledger.
      const current = () =>
        journal()
          .select("updated_at,signature")
          .eq("business_id", business_id)
          .eq("doc_key", duesKey)
          .maybeSingle();
      let prior = await data(current());
      const values = { state: "done", detail, updated_at: checkedAt };
      if (!prior) {
        const { error } = await journal().insert({
          business_id,
          doc_key: duesKey,
          signature: duesSignature,
          ...values,
        });
        if (!error) return;
        if (error.code !== "23505") throw Error(error.message);
        prior = await data(current());
      }
      if (
        prior?.signature !== duesSignature ||
        Date.parse(prior.updated_at) > Date.parse(checkedAt)
      )
        throw Error("Different or newer Tally balances already saved");
      await data(
        journal()
          .update(values)
          .eq("business_id", business_id)
          .eq("doc_key", duesKey)
          .eq("signature", duesSignature)
          .eq("updated_at", prior.updated_at)
          .select("doc_key")
          .single(),
      );
    },
    async reserve(doc_key, signature) {
      const { error } = await journal().insert({
        business_id,
        doc_key,
        signature,
        state: "sending",
      });
      if (error?.code === "23505") return false;
      if (error) throw Error(error.message);
      return true;
    },
    async finish(key, state, detail) {
      await data(
        journal()
          .update({ state, detail, updated_at: new Date().toISOString() })
          .eq("business_id", business_id)
          .eq("doc_key", key)
          .select("doc_key")
          .single(),
      );
    },
    async inbound(r, customer, bill, request) {
      // Unallocated receipts are saved exclusively through saveDues().
      // Reject a misrouted history row even if a caller supplies a bill ID.
      if (
        cfg.preview ||
        !cfg.pull ||
        !r.valid ||
        !customer ||
        !r.guid ||
        !request ||
        (r.type !== "Sales" && (r.type !== "Receipt" || !bill || !r.ref || r.historyReason))
      )
        throw Error("Cannot post an unverified voucher or an unallocated receipt");
      const common = {
        p_business_id: business_id,
        p_customer_id: customer,
        p_request_key: request,
        p_notes: "Tally " + r.guid,
      };
      if (r.type === "Sales") {
        const due = new Date(Date.parse(r.date) + (r.creditDays ?? cfg.creditDays) * 86400000)
          .toISOString()
          .slice(0, 10);
        return await data(
          db.rpc("create_bill_entry", {
            ...common,
            p_bill_number: r.number,
            p_bill_date: r.date,
            p_description: "Tally sale " + r.number,
            p_total_amount: r.amount,
            p_amount_received: 0,
            p_payment_method: "cash",
            p_due_date: due,
          }),
        );
      } else
        await data(
          db.rpc("record_payment", {
            ...common,
            p_bill_id: bill,
            p_amount: r.amount,
            p_paid_at: r.date + "T12:00:00+05:30",
            p_payment_method:
              r.ledger.trim().toLowerCase() === cfg.cash.trim().toLowerCase()
                ? "cash"
                : "bank_transfer",
          }),
        );
    },
  };
}
