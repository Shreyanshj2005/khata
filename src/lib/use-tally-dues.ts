import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useBusiness } from "@/lib/business-context";
import { duesKey, duesSignature, readDueSnapshot } from "@/lib/tally-due";

export function useTallyDues() {
  const { businessId, role, currencyCode } = useBusiness();
  const allowed = ["owner", "admin"].includes(role.toLowerCase()) && currencyCode === "INR";
  const query = useQuery({
    queryKey: ["tally-dues", businessId],
    enabled: allowed,
    retry: false,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await (supabase as SupabaseClient)
        .from("khata_tally_journal")
        .select("detail")
        .eq("business_id", businessId)
        .eq("doc_key", duesKey)
        .eq("signature", duesSignature)
        .eq("state", "done")
        .maybeSingle();
      if (error) throw Error("Could not refresh Tally customer balances.");
      return data ? readDueSnapshot(data.detail, businessId) : null;
    },
  });
  return { data: allowed ? query.data : null, failed: allowed && query.isError };
}
