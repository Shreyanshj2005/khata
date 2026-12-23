import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Archive, ArchiveRestore } from "lucide-react";

import { toast } from "sonner";
import { archiveKey, setArchived } from "@/lib/customer-archive";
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

type Props = { id: string; name: string; mobile: string; archived: boolean; compact?: boolean };
export function ArchiveCustomer({ id, name, mobile, archived, compact = false }: Props) {
  const { businessId, role } = useBusiness();
  const cache = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  if (!id || !["owner", "admin"].includes(role.toLowerCase())) return null;
  const action = archived ? "Restore" : "Archive";
  const Icon = archived ? ArchiveRestore : Archive;
  async function confirm() {
    if (pending) return;
    setPending(true);
    try {
      await setArchived(businessId, id, !archived);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not update the customer.");
      setPending(false);
      return;
    }
    setOpen(false);
    setPending(false);
    toast.success(archived ? "Customer restored to Active." : "Customer moved to Archived.");
    const key = archiveKey(businessId);
    await cache.cancelQueries({ queryKey: key });
    cache.setQueryData<string[]>(
      key,
      (ids) => ids && (archived ? ids.filter((x) => x !== id) : [...new Set([...ids, id])]),
    );
    await cache.invalidateQueries({ queryKey: key });
    if (!compact && !archived) await navigate({ to: "/customers" });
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
          className="shrink-0"
          aria-label={compact ? action + " " + name : action + " customer"}
          title={action + " customer"}
        >
          <Icon aria-hidden className="size-4" />
          {!compact && action + " customer"}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="w-[calc(100%-2rem)] rounded-xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{action} this customer?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-sm">
              <p className="break-words font-semibold text-foreground">
                {name}
                {mobile && " · " + mobile}
              </p>
              <p>
                {archived
                  ? "This customer will return to your active list."
                  : "This customer will move to Archived. Restore them anytime. A new bill also restores them automatically."}
              </p>
              <p>All bills, payments and reports will stay unchanged.</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button type="button" onClick={confirm} disabled={pending}>
            {pending ? "Saving…" : action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
