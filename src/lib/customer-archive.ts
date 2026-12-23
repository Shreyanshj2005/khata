import type { SupabaseClient } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

const db = supabase as SupabaseClient;
export const archiveKey = (businessId: string) => ["customer-archives", businessId];
export const archiveSetup =
  "Customer archive needs setup. Ask the administrator to run setup/07-customer-archive.sql.";
export function useArchives(businessId: string) {
  return useQuery({
    queryKey: archiveKey(businessId),
    retry: false,
    refetchInterval: 60000,
    queryFn: async () => {
      const ids: string[] = [];
      for (;;) {
        const { data, error } = await db
          .from("khata_customer_archives")
          .select("customer_id")
          .eq("business_id", businessId)
          .order("customer_id")
          .range(ids.length, ids.length + 499);
        if (error)
          throw Error(
            ["PGRST205", "42P01"].includes(error.code)
              ? archiveSetup
              : "Could not load archive status. Showing all customers.",
          );
        ids.push(...data.map((row) => String(row.customer_id)));
        if (data.length < 500) return ids;
      }
    },
    select: (ids) => new Set(ids),
  });
}
export function isArchived(
  ids: Set<string> | undefined,
  id: string | null,
  balance: number | null,
) {
  return !!id && balance === 0 && !!ids?.has(id);
}
export async function setArchived(businessId: string, id: string, archived: boolean) {
  const { data, error } = await db.rpc("khata_set_customer_archived", {
    p_business_id: businessId,
    p_customer_id: id,
    p_archived: archived,
  });
  if (error)
    throw Error(
      ["PGRST202", "42883"].includes(error.code)
        ? archiveSetup
        : "Could not update this customer. Refresh and try again.",
    );
  if (data === "forbidden")
    throw Error("Only a shop owner or admin can archive or restore a customer.");
  if (data === "missing") throw Error("This customer is no longer available in this shop.");
  if (data === "unsettled")
    throw Error("The balance must be zero before you can archive this customer.");
  if (data !== (archived ? "archived" : "active"))
    throw Error("Refresh the list to check this customer's status.");
}
