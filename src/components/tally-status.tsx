import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
const status = z.object({
  company: z.string(),
  state: z.string(),
  detail: z.string(),
  checked_at: z.string(),
});
export function TallyStatus({ shop }: { shop: string }) {
  const client = useQueryClient();
  const last = useRef("");
  const { data, error, isPending } = useQuery({
    queryKey: ["desktop-tally", shop],
    refetchInterval: 60000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await (supabase as SupabaseClient)
        .from("khata_tally_status")
        .select("company,state,detail,checked_at")
        .eq("business_id", shop)
        .maybeSingle();
      if (error) throw Error(error.message);
      return data ? status.parse(data) : null;
    },
  });
  useEffect(() => {
    if (data && data.checked_at !== last.current) {
      last.current = data.checked_at;
      for (const key of [
        "bills",
        "customers",
        "dashboard",
        "customer",
        "ledger-contact",
        "tally-dues",
      ])
        void client.invalidateQueries({ queryKey: [key, shop] });
    }
  }, [data, client, shop]);
  const stale = data && Date.now() - Date.parse(data.checked_at) > 180000;
  return (
    <section className="mt-4 space-y-1 rounded-lg bg-muted p-3 text-sm">
      <h3 className="font-semibold">
        Desktop sync ·{" "}
        {isPending
          ? "Checking…"
          : error
            ? "Unavailable"
            : !data
              ? "Not linked"
              : stale
                ? "No recent contact"
                : data.state === "review"
                  ? "Needs review"
                  : data.state === "online"
                    ? "Connected"
                    : "Offline"}
      </h3>
      <p className="break-all text-xs">
        Shop ID · <code>{shop}</code>
      </p>
      {data ? (
        <>
          <p>
            {data.company} · Last check {new Date(data.checked_at).toLocaleString("en-IN")}
          </p>
          <p className="break-words">{data.detail}</p>
          <p>
            Keep TallyPrime open. Avoid manually importing or exporting vouchers covered by sync.
          </p>
        </>
      ) : (
        <p>
          Apply setup/04-tally-sync.sql and setup/05-customer-ledgers.sql in order if missing, then
          run npm run tally-setup and npm run tally-install on the Windows PC running TallyPrime.
        </p>
      )}
    </section>
  );
}
