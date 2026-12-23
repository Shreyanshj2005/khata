import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useBusiness } from "@/lib/business-context";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const ledger = z.object({
  address: z.string(),
  gstin: z.string(),
  credit_days: z.number().nullable(),
  source_mobile: z.string(),
  managed: z.boolean(),
  approved_number: z.string().nullable(),
});
const db = supabase as SupabaseClient;
type Props = { id: string; mobile: string };
export function TallyContact({ id, mobile }: Props) {
  const { businessId } = useBusiness();
  const { data, error } = useQuery({
    queryKey: ["ledger-contact", businessId, id],
    retry: false,
    refetchInterval: 60000,
    queryFn: async () => {
      const result = await db
        .from("khata_tally_customers")
        .select("address,gstin,credit_days,source_mobile,managed,approved_number")
        .eq("business_id", businessId)
        .eq("customer_id", id)
        .maybeSingle();
      if (result.error) throw Error(result.error.message);
      return result.data ? ledger.parse(result.data) : null;
    },
  });
  if (error)
    return (
      <p className="text-sm text-muted-foreground">
        Tally contact unavailable. Check the connection and customer ledger setup.
      </p>
    );
  if (!data) return null;
  return (
    <section className="rounded-xl border bg-card p-5 text-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Tally customer ledger</h2>
        {data.managed && (
          <span className="rounded-md bg-muted px-2 py-1 text-xs">
            {data.approved_number ? "WhatsApp consent confirmed" : "WhatsApp reminders paused"}
          </span>
        )}
      </div>
      {data.address && <p>{data.address}</p>}
      <div className="flex flex-wrap gap-4 text-muted-foreground">
        {data.gstin && <span>GSTIN · {data.gstin}</span>}
        {data.credit_days !== null && <span>Credit period · {data.credit_days} days</span>}
        <span>Tally mobile · {data.source_mobile || "Missing or invalid"}</span>
      </div>
      {data.source_mobile &&
        mobile &&
        data.source_mobile !== mobile.replace(/\D/g, "").slice(-10) && (
          <p className="font-medium">
            The Tally mobile differs from Khata. Verify the correct number before sending reminders.
          </p>
        )}
      {data.managed && (
        <EditContact
          key={[id, mobile, data.approved_number].join(":")}
          id={id}
          mobile={mobile}
          approved={data.approved_number}
        />
      )}
    </section>
  );
}

function EditContact({ id, mobile, approved }: Props & { approved: string | null }) {
  const { businessId, role } = useBusiness();
  const client = useQueryClient();
  const [number, change] = useState(mobile);
  const [consent, confirm] = useState(Boolean(approved));
  const [busy, setBusy] = useState(false);
  if (!["owner", "admin"].includes(role.toLowerCase()))
    return <p>Ask a shop administrator to verify this contact.</p>;
  async function save() {
    const digits = number.replace(/[\s()+-]/g, "").replace(/^(?:0091|91|0)(?=[6-9]\d{9}$)/, "");
    if ((consent || number.trim()) && !/^[6-9]\d{9}$/.test(digits)) {
      toast.error("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await db.rpc("confirm_tally_contact", {
        p_business_id: businessId,
        p_customer_id: id,
        p_mobile: digits,
        p_consent: consent,
      });
      if (error) throw Error(error.message);
      await Promise.all(
        ["customers", "customer", "ledger-contact", "whatsapp"].map((k) =>
          client.invalidateQueries({ queryKey: [k, businessId] }),
        ),
      );
      toast.success("Contact saved.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save contact.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset className="space-y-3 border-t pt-3" disabled={busy}>
      <label className="block max-w-xs">
        Khata mobile
        <Input
          type="tel"
          placeholder="10-digit mobile"
          value={number}
          onChange={(e) => {
            change(e.target.value);
            confirm(false);
          }}
        />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={consent} onChange={(e) => confirm(e.target.checked)} />
        Customer agreed to WhatsApp payment reminders on this number.
      </label>
      <Button size="sm" onClick={save}>
        {busy ? "Saving…" : "Save contact"}
      </Button>
    </fieldset>
  );
}
