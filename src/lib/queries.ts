import { queryOptions } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type RecordPaymentArgs = Database["public"]["Functions"]["record_payment"]["Args"];

export type BusinessSummary = {
  businessId: string;
  role: string;
  name: string;
  currencyCode: string;
};

export const customerKeys = (businessId: string) => ["customers", businessId] as const;

export const businessesQueryOptions = (userId: string) =>
  queryOptions({
    queryKey: ["businesses", userId],
    queryFn: async (): Promise<BusinessSummary[]> => {
      const { data, error } = await supabase
        .from("business_members")
        .select("business_id, member_role, businesses(id, name, currency_code)")
        .eq("user_id", userId);

      if (error) throw new Error(error.message);

      return (data ?? [])
        .map((row) => {
          const business = row.businesses as unknown as {
            id: string;
            name: string;
            currency_code: string;
          } | null;
          if (!business) return null;
          return {
            businessId: business.id,
            role: row.member_role,
            name: business.name,
            currencyCode: business.currency_code,
          } satisfies BusinessSummary;
        })
        .filter((row): row is BusinessSummary => row !== null);
    },
  });

export const dashboardQueryOptions = (businessId: string) =>
  queryOptions({
    queryKey: ["dashboard", businessId],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("business_dashboard_summary")
        .select("*")
        .eq("business_id", businessId)
        .maybeSingle();

      if (error) throw new Error(error.message);
      return data;
    },
  });

async function allRows<T>(
  fetchPage: (
    offset: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  const rows: T[] = [];
  while (true) {
    const { data, error } = await fetchPage(rows.length);
    if (error) throw Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 500) return rows;
  }
}
export const customersQueryOptions = (businessId: string) =>
  queryOptions({
    queryKey: customerKeys(businessId),
    refetchInterval: 60_000,
    queryFn: async () => {
      return allRows((offset) =>
        supabase
          .from("customer_balances")
          .select("*")
          .eq("business_id", businessId)
          .order("balance_due", { ascending: false })
          .order("customer_id")
          .range(offset, offset + 499),
      );
    },
  });

export const billsQueryOptions = (businessId: string) =>
  queryOptions({
    queryKey: ["bills", businessId],
    refetchInterval: 60_000,
    queryFn: async () => {
      return allRows((offset) =>
        supabase
          .from("bill_balances")
          .select("*")
          .eq("business_id", businessId)
          .order("bill_date", { ascending: false })
          .order("bill_id")
          .range(offset, offset + 499),
      );
    },
  });

export const customerDetailQueryOptions = (businessId: string, customerId: string) =>
  queryOptions({
    queryKey: ["customer", businessId, customerId],
    refetchInterval: 60_000,
    queryFn: async () => {
      const [balance, bills, payments, reminders] = await Promise.all([
        supabase
          .from("customer_balances")
          .select("*")
          .eq("business_id", businessId)
          .eq("customer_id", customerId)
          .maybeSingle(),
        supabase
          .from("bill_balances")
          .select("*")
          .eq("business_id", businessId)
          .eq("customer_id", customerId)
          .order("bill_date", { ascending: false }),
        supabase
          .from("payments")
          .select("*")
          .eq("business_id", businessId)
          .eq("customer_id", customerId)
          .order("paid_at", { ascending: false }),
        supabase
          .from("whatsapp_messages")
          .select("*")
          .eq("business_id", businessId)
          .eq("customer_id", customerId)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);

      if (balance.error) throw new Error(balance.error.message);
      if (bills.error) throw new Error(bills.error.message);
      if (payments.error) throw new Error(payments.error.message);
      if (reminders.error) throw new Error(reminders.error.message);

      return {
        customer: balance.data,
        bills: bills.data ?? [],
        payments: payments.data ?? [],
        reminders: reminders.data ?? [],
      };
    },
  });

export const whatsappStatusQueryOptions = (businessId: string) =>
  queryOptions({
    queryKey: ["whatsapp-status", businessId],
    retry: false,
    refetchOnWindowFocus: "always",
    refetchInterval: 60000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("whatsapp_settings")
        .select("connection_state,reminders_enabled,template_status,connected_phone_number")
        .eq("business_id", businessId)
        .maybeSingle();
      if (error) throw Error("WhatsApp status unavailable");
      return data;
    },
  });

export const whatsappOverviewQueryOptions = (businessId: string) =>
  queryOptions({
    queryKey: ["whatsapp", businessId],
    refetchInterval: (query) => {
      const data = query.state.data;
      if (
        data?.settings?.template_status === "CHECKING" &&
        Date.now() - Date.parse(data.settings.updated_at) < 90000
      )
        return 4000;
      return data?.settings?.template_status === "PENDING" ||
        data?.messages.some((message) =>
          ["pending", "sending", "accepted", "sent"].includes(message.status),
        )
        ? 30000
        : false;
    },
    queryFn: async () => {
      const [settings, messages] = await Promise.all([
        supabase.from("whatsapp_settings").select("*").eq("business_id", businessId).maybeSingle(),
        supabase
          .from("whatsapp_messages")
          .select("*, customers(name), bills(bill_number)")
          .eq("business_id", businessId)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);
      if (settings.error) throw new Error(settings.error.message);
      if (messages.error) throw new Error(messages.error.message);
      return {
        settings: settings.data,
        messages: (messages.data ?? []).map((message) => ({
          ...message,
          customerName: message.customers?.name ?? "Customer",
          billNumber: message.bills?.bill_number ?? "Bill",
        })),
      };
    },
  });

export async function createBusiness(name: string): Promise<string> {
  const { data, error } = await supabase.rpc("create_business", { business_name: name });
  if (error) throw new Error(error.message);
  return data as string;
}

export type NewCustomer = {
  name: string;
  mobile: string;
  whatsappNumber: string;
  openingBalance: number;
  notes: string;
};

export async function addCustomer(businessId: string, input: NewCustomer): Promise<void> {
  const { error } = await supabase.from("customers").insert({
    business_id: businessId,
    name: input.name.trim(),
    mobile: input.mobile.trim(),
    whatsapp_number: input.whatsappNumber.trim() || null,
    opening_balance: input.openingBalance,
    notes: input.notes.trim() || null,
  });
  if (error) throw new Error(error.message);
}

export type NewBill = {
  requestKey?: string;
  customerId: string;
  billNumber: string;
  billDate: string;
  dueDate: string;
  description: string;
  totalAmount: number;
  amountReceived: number;
  paymentMethod: string;
  notes: string;
};

export async function addBill(businessId: string, input: NewBill): Promise<void> {
  const { error } = await supabase.rpc("create_bill_entry", {
    p_business_id: businessId,
    p_customer_id: input.customerId,
    p_bill_number: input.billNumber.trim(),
    p_bill_date: input.billDate,
    p_description: input.description.trim() || "Credit bill",
    p_total_amount: input.totalAmount,
    p_amount_received: input.amountReceived,
    p_payment_method: input.paymentMethod,
    p_due_date: input.dueDate || input.billDate,
    p_notes: input.notes.trim(),
    p_request_key: input.requestKey ?? crypto.randomUUID(),
  });
  if (error) throw new Error(error.message);
}

export type NewPayment = {
  customerId: string;
  billId: string | null;
  amount: number;
  paymentMethod: string;
  paidAt: string;
  notes: string;
};

export async function recordPayment(businessId: string, input: NewPayment): Promise<void> {
  const args = {
    p_business_id: businessId,
    p_customer_id: input.customerId,
    p_bill_id: input.billId,
    p_amount: input.amount,
    p_payment_method: input.paymentMethod,
    p_paid_at: new Date(`${input.paidAt}T12:00:00+05:30`).toISOString(),
    p_notes: input.notes.trim(),
    p_request_key: crypto.randomUUID(),
  } as unknown as RecordPaymentArgs;

  const { error } = await supabase.rpc("record_payment", args);
  if (error) throw new Error(error.message);
}

export async function updateCustomer(
  businessId: string,
  customerId: string,
  input: Pick<NewCustomer, "name" | "mobile" | "whatsappNumber" | "notes">,
): Promise<void> {
  const { error } = await supabase
    .from("customers")
    .update({
      name: input.name.trim(),
      mobile: input.mobile.trim(),
      whatsapp_number: input.whatsappNumber.trim() || null,
      notes: input.notes.trim() || null,
    })
    .eq("business_id", businessId)
    .eq("id", customerId);
  if (error) throw new Error(error.message);
}
