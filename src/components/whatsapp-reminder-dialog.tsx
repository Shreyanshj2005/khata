import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { MessageCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useBusiness } from "@/lib/business-context";
import { formatDate, formatMoney } from "@/lib/money";
import { sendManualWhatsappReminderFn } from "@/lib/whatsapp.functions";
import { buildReminderBody } from "@/lib/whatsapp-shared";

type ReminderBill = {
  bill_id: string | null;
  bill_number: string | null;
  bill_date: string | null;
  due_date: string | null;
  balance_due: number | null;
};

export function WhatsAppReminderDialog({
  customerId,
  customerName,
  bills,
}: {
  customerId: string;
  customerName: string;
  bills: ReminderBill[];
}) {
  const business = useBusiness();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const unpaidBills = bills.filter((bill) => bill.bill_id && (bill.balance_due ?? 0) > 0);
  const [billId, setBillId] = useState(unpaidBills[0]?.bill_id ?? "");
  const sendReminder = useServerFn(sendManualWhatsappReminderFn);

  const selectedBill = unpaidBills.find((bill) => bill.bill_id === billId) ?? unpaidBills[0];
  const preview = selectedBill
    ? buildReminderBody({
        customerName,
        businessName: business.name,
        amountDue: selectedBill.balance_due ?? 0,
        billNumber: selectedBill.bill_number ?? "Credit bill",
        dueDate: selectedBill.due_date ?? selectedBill.bill_date ?? "Not specified",
      })
    : "";

  const mutation = useMutation({
    mutationFn: sendReminder,
    onSuccess: async (result) => {
      if (result.ok) {
        toast.success(
          "Reminder accepted by WhatsApp. Delivery updates will appear in the history.",
        );
        setOpen(false);
      } else {
        toast.error(result.error ?? "Could not send the reminder.");
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["customer", business.businessId, customerId] }),
        queryClient.invalidateQueries({ queryKey: ["whatsapp", business.businessId] }),
      ]);
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not send the reminder."),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={unpaidBills.length === 0}>
          <MessageCircle className="mr-2 h-4 w-4" />
          WhatsApp reminder
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send a WhatsApp reminder</DialogTitle>
          <DialogDescription>
            Uses your approved WhatsApp template. Configure it on the{" "}
            <Link to="/reminders" className="font-medium text-primary underline underline-offset-4">
              Reminders page
            </Link>
            .
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="reminder-bill">Bill to remind about</Label>
            <Select value={selectedBill?.bill_id ?? ""} onValueChange={setBillId}>
              <SelectTrigger id="reminder-bill">
                <SelectValue placeholder="Choose an unpaid bill" />
              </SelectTrigger>
              <SelectContent>
                {unpaidBills.map((bill) => (
                  <SelectItem key={bill.bill_id ?? undefined} value={bill.bill_id ?? ""}>
                    {bill.bill_number} · {formatMoney(bill.balance_due, business.currencyCode)} due
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {selectedBill ? (
            <div className="rounded-xl bg-muted p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Message preview
              </p>
              <p className="mt-2 text-sm text-foreground">{preview}</p>
              <p className="mt-3 text-xs text-muted-foreground">
                Due {formatDate(selectedBill.due_date ?? selectedBill.bill_date)}
              </p>
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
              This customer has no outstanding bills.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button
            disabled={!selectedBill?.bill_id || mutation.isPending}
            onClick={() => {
              if (!selectedBill?.bill_id) return;
              mutation.mutate({
                data: { businessId: business.businessId, customerId, billId: selectedBill.bill_id },
              });
            }}
          >
            {mutation.isPending ? "Sending…" : "Send reminder"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
