import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useBusiness } from "@/lib/business-context";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

const reasons: Record<string, string> = {
  forbidden: "Only an owner or admin can delete a customer.",
  missing: "This customer is no longer in this shop. Refresh the customer list.",
  changed: "The customer details changed. Refresh and check the profile again.",
  opening_balance: "This customer has an opening balance. The profile must stay in your khata.",
  ledger: "This customer has bills or payments. The profile is kept even when the balance is zero.",
  tally: "This customer is linked to a Tally ledger. Deletion is blocked to protect sync.",
  reminders: "This customer has WhatsApp reminder history. The profile must stay in your khata.",
  linked: "Another record still uses this customer. The profile was kept.",
};
type Props = { id: string; name: string; mobile: string; compact?: boolean };
export function DeleteCustomer({ id, name, mobile, compact = false }: Props) {
  const { businessId, role } = useBusiness();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  if (!id || !["owner", "admin"].includes(role.toLowerCase())) return null;
  async function remove() {
    if (pending) return;
    setPending(true);
    setMessage("");
    try {
      const { data, error } = await (supabase as SupabaseClient).rpc("khata_delete_customer", {
        p_business_id: businessId,
        p_customer_id: id,
        p_name: name,
        p_mobile: mobile,
      });
      if (error?.code === "PGRST202" || error?.code === "42883") {
        setMessage(
          "Deletion is not set up yet. Ask the administrator to apply setup/06-delete-customer.sql.",
        );
        return;
      }
      if (error) throw error;
      if (data !== "deleted") {
        setMessage(
          reasons[String(data)] ?? "Deletion could not be confirmed. Refresh and check the list.",
        );
        return;
      }
    } catch {
      setMessage("Could not confirm deletion. Refresh the customer list before retrying.");
      return;
    } finally {
      setPending(false);
    }
    setOpen(false);
    toast.success("Customer deleted.");
    const list = ["customers", businessId];
    await cache.cancelQueries({ queryKey: list });
    cache.setQueryData<Array<{ customer_id: string | null }>>(list, (rows) =>
      rows?.filter((row) => row.customer_id !== id),
    );
    if (!compact) await navigate({ to: "/customers", replace: true });
    for (const key of ["customer", "ledger-contact"])
      cache.removeQueries({ queryKey: [key, businessId, id] });
    await Promise.all(
      ["customers", "dashboard", "bills", "whatsapp"].map((key) =>
        cache.invalidateQueries({ queryKey: [key, businessId] }),
      ),
    );
  }
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) {
          setMessage("");
          setOpen(next);
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant={compact ? "ghost" : "outline"}
          size={compact ? "icon" : "default"}
          className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
          aria-label={compact ? "Delete customer " + name : "Delete customer"}
          title="Delete customer"
        >
          <Trash2 aria-hidden className="size-4" />
          {!compact && "Delete customer"}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="w-[calc(100%-2rem)] rounded-xl">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this customer?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-sm">
              <p className="break-words font-semibold text-foreground">
                {name}
                {mobile && " · " + mobile}
              </p>
              <p>
                This permanently removes the customer profile from this shop. You cannot undo it.
              </p>
              <p>
                Customers with an opening balance, bills, payments, reminders or a linked Tally
                ledger are protected.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{message ? "Close" : "Cancel"}</AlertDialogCancel>
          {!message && (
            <Button type="button" variant="destructive" onClick={remove} disabled={pending}>
              {pending ? "Deleting…" : "Delete permanently"}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
