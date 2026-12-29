import { createClient } from "@supabase/supabase-js";
import { post, readVouchers, otherVouchers } from "../tally.mjs";
import { syncDebtors } from "../dues.mjs";
import { paymentReport, diagnosis } from "../report.mjs";
import { cloudFetch, storeFor } from "../store.mjs";
import { sync } from "../sync.mjs";
export const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
import { companyRequest, booksDate } from "../paid.mjs";
export { companyRequest };
export async function companies(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Check the Tally port.");
  let doc;
  try {
    doc = await post({ port }, companyRequest);
  } catch {
    throw Error(
      "Open TallyPrime and load your company. Enable HTTP/XML on port " + port + " and retry.",
    );
  }
  const env = doc.ENVELOPE;
  const rows = [env?.BODY?.DATA?.COLLECTION?.COMPANY]
    .flat()
    .filter(Boolean)
    .map((c) => ({
      name: c["@_NAME"] || c.NAME,
      guid: c.GUID || "",
      booksFrom: booksDate(c, today()),
    }))
    .filter((c) => typeof c.name === "string" && c.name);
  if (env?.HEADER?.STATUS !== "1" || !rows.length)
    throw Error("No company found. Load the company in TallyPrime and retry.");
  if (new Set(rows.map((c) => c.name.toLowerCase())).size !== rows.length)
    throw Error("Close duplicate company names in TallyPrime first.");
  return rows;
}
export function backend(storage) {
  const db = createClient(PUBLIC_URL, PUBLIC_KEY, {
    global: { fetch: cloudFetch },
    auth: {
      storage,
      storageKey: "khata-connect",
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return {
    async login({ email, password }) {
      const { data, error } = await db.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw Error("Sign-in failed. Check internet, verified email and password.");
      const result = await db
        .from("business_members")
        .select("business_id,member_role,businesses(name)")
        .eq("user_id", data.user.id);
      if (result.error)
        throw Error("Cannot load shops. Check your Khata membership and Supabase setup.");
      const shops = result.data
        .filter((m) => m.businesses && ["admin", "owner"].includes(m.member_role.toLowerCase()))
        .map((m) => ({ id: m.business_id, name: m.businesses.name }));
      if (!shops.length) throw Error("A Khata owner or admin account with a shop is required.");
      return shops;
    },
    companies,
    async logout() {
      await db.auth.signOut({ scope: "local" }).catch(() => {});
    },
    async stop(cfg) {
      await storeFor(db, cfg)
        .heartbeat("offline", "Paused on PC")
        .catch(() => {});
    },
    async run(cfg) {
      const store = storeFor(db, cfg);
      const { data, error } = await db.auth.getSession();
      if (error || !data.session)
        throw Error("Session unavailable. Check internet or disconnect and sign in again.");
      let bound = false;
      try {
        const matches = await companies(cfg.port);
        const selected = matches.find((c) => c.name === cfg.company && c.guid === cfg.guid);
        if (!selected)
          throw Error("Reopen the linked Tally company. Sync stopped to protect your records.");
        await store.bind();
        bound = true;
        const to = today();
        const ledgers = await syncDebtors({ ...cfg, booksFrom: selected.booksFrom }, store, to);
        const { doc, rows: vouchers } = await readVouchers(cfg, to);
        const period = { from: cfg.from, to };
        const result = await sync(
          cfg,
          store,
          vouchers,
          (xml) => post(cfg, xml),
          ledgers.allowed,
          ledgers.receiptIndex,
        );
        const issues = [...ledgers.issues, ...result.issues],
          list = cfg.preview ? "plans" : "done";
        const payments = paymentReport(result.receipts, cfg.preview, true);
        payments.other = otherVouchers(doc, period).map(
          (row) =>
            row.type +
            " " +
            row.number +
            " · " +
            (row.date || "date missing") +
            (row.type === "Sales"
              ? "\n" +
                (result.sales.get(JSON.stringify([row.number, row.date])) ||
                  "Sales bill. Check the separate receipt for payment.")
              : "\nThis voucher type is not imported as a customer receipt."),
        );
        const summary =
          (cfg.preview ? "Preview only • no records saved" : "Changes this check") +
          "\nCustomers: " +
          ledgers[list].length +
          " · Bill entries: " +
          result[list].length +
          " · To review: " +
          issues.length +
          "\nLinked debtors: " +
          ledgers.allowed.size +
          " · Sales read: " +
          vouchers.filter((v) => v.type === "Sales").length +
          (!cfg.preview && result.plans.length
            ? "\nQueued vouchers: " + result.plans.length + " · Keep Tally open for the next batch."
            : "");
        await store.heartbeat(
          issues.length ? "review" : "online",
          summary + " · " + payments.summary + " · " + ledgers.dues.coverage,
        );
        return {
          summary,
          dues: ledgers.dues,
          diagnosis: diagnosis(result, ledgers, vouchers),
          payments,
          lines: [...issues, ...ledgers[list], ...result[list]]
            .filter((line) => !line.startsWith("Import Receipt "))
            .slice(0, 100),
          issues: issues.length,
          time: new Date().toISOString(),
        };
      } catch (e) {
        if (bound)
          await store.heartbeat("offline", "Check Khata Connect on the PC").catch(() => {});
        throw e;
      }
    },
  };
}
