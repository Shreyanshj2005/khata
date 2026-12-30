import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  buildReminderBody,
  isValidWhatsappRecipient,
  normalizeWhatsappNumber,
} from "@/lib/whatsapp-shared";

const businessInput = z.object({ businessId: z.string().uuid() });

export const syncWhatsappSetupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) =>
    businessInput
      .extend({ photo: z.boolean().optional(), recover: z.boolean().optional() })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: member, error: memberError } = await context.supabase
      .from("business_members")
      .select("member_role")
      .eq("business_id", data.businessId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (memberError || !member || !["admin", "owner"].includes(member.member_role.toLowerCase()))
      throw Error("Only the shop owner or an admin can manage WhatsApp.");

    if (data.recover) {
      const { checkSavedConnection } = await import("@/lib/whatsapp-signup.server");
      return checkSavedConnection(data.businessId);
    }
    const { syncWhatsappSetup } = await import("@/lib/whatsapp.server");
    return syncWhatsappSetup(data.businessId, data.photo);
  });

export const createWhatsappTemplateFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => businessInput.parse(data))
  .handler(async ({ data, context }) => {
    const { data: member, error: memberError } = await context.supabase
      .from("business_members")
      .select("member_role")
      .eq("business_id", data.businessId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (memberError || !member || !["admin", "owner"].includes(member.member_role.toLowerCase()))
      throw Error("Only the shop owner or an admin can manage WhatsApp.");

    try {
      const { createWhatsappReminderTemplate, syncWhatsappSetup } =
        await import("@/lib/whatsapp.server");
      const current = await syncWhatsappSetup(data.businessId);
      if (!current.ok || current.templateStatus !== "NOT_CREATED") return current;
      return await createWhatsappReminderTemplate(data.businessId);
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : "Could not create the reminder template.",
      };
    }
  });

export const setWhatsappAutomationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => businessInput.extend({ enabled: z.boolean() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: member, error: memberError } = await context.supabase
      .from("business_members")
      .select("member_role")
      .eq("business_id", data.businessId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (memberError || !member || !["admin", "owner"].includes(member.member_role.toLowerCase()))
      throw Error("Only the shop owner or an admin can manage WhatsApp.");

    if (data.enabled) {
      const { syncWhatsappSetup } = await import("@/lib/whatsapp.server");
      const setup = await syncWhatsappSetup(data.businessId);
      if (!setup.ok) return { ok: false as const, error: setup.error };
      if (setup.templateStatus !== "APPROVED") {
        return {
          ok: false as const,
          error: "Meta must approve the reminder template before automatic reminders can start.",
        };
      }
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("whatsapp_settings").upsert(
      {
        business_id: data.businessId,
        reminders_enabled: data.enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "business_id" },
    );
    if (error) return { ok: false as const, error: error.message };
    return { ok: true as const, enabled: data.enabled };
  });

export const sendManualWhatsappReminderFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) =>
    z
      .object({
        businessId: z.string().uuid(),
        customerId: z.string().uuid(),
        billId: z.string().uuid(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: isMember, error: memberError } = await context.supabase.rpc(
      "is_business_member",
      {
        target_business_id: data.businessId,
      },
    );
    if (memberError || !isMember) throw new Error("You do not have access to this shop.");

    const { syncWhatsappSetup, sendWhatsappMessageById } = await import("@/lib/whatsapp.server");
    const setup = await syncWhatsappSetup(data.businessId);
    if (!setup.ok) return { ok: false as const, status: "failed", error: setup.error };
    if (setup.templateStatus !== "APPROVED") {
      return {
        ok: false as const,
        status: "failed",
        error: "Meta must approve the reminder template before you can send a reminder.",
      };
    }

    const [billResult, customerResult] = await Promise.all([
      context.supabase
        .from("bill_balances")
        .select("bill_id, bill_number, bill_date, due_date, balance_due, business_id, customer_id")
        .eq("business_id", data.businessId)
        .eq("customer_id", data.customerId)
        .eq("bill_id", data.billId)
        .maybeSingle(),
      context.supabase
        .from("customers")
        .select("id, name, mobile, whatsapp_number")
        .eq("business_id", data.businessId)
        .eq("id", data.customerId)
        .maybeSingle(),
    ]);
    if (billResult.error)
      return { ok: false as const, status: "failed", error: billResult.error.message };
    if (customerResult.error)
      return { ok: false as const, status: "failed", error: customerResult.error.message };
    const bill = billResult.data;
    const customer = customerResult.data;
    if (!bill || !customer)
      return { ok: false as const, status: "failed", error: "Bill or customer not found." };
    if ((bill.balance_due ?? 0) <= 0) {
      return { ok: false as const, status: "cancelled", error: "This bill is already settled." };
    }

    const recipient = normalizeWhatsappNumber(customer.whatsapp_number || customer.mobile);
    if (!isValidWhatsappRecipient(recipient)) {
      return {
        ok: false as const,
        status: "failed",
        error: "Add a valid WhatsApp number for this customer first.",
      };
    }

    const { data: business, error: businessError } = await context.supabase
      .from("businesses")
      .select("name")
      .eq("id", data.businessId)
      .maybeSingle();
    if (businessError || !business) {
      return {
        ok: false as const,
        status: "failed",
        error: businessError?.message ?? "Shop not found.",
      };
    }

    const preview = buildReminderBody({
      customerName: customer.name,
      businessName: business.name,
      amountDue: bill.balance_due ?? 0,
      billNumber: bill.bill_number ?? "Credit bill",
      dueDate: bill.due_date ?? bill.bill_date ?? "Not specified",
    });
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: inserted, error: insertError } = await supabaseAdmin
      .from("whatsapp_messages")
      .insert({
        business_id: data.businessId,
        customer_id: data.customerId,
        bill_id: data.billId,
        kind: "manual",
        dedupe_key: `manual:${crypto.randomUUID()}`,
        recipient,
        message_preview: preview,
      })
      .select("id")
      .single();
    if (insertError) return { ok: false as const, status: "failed", error: insertError.message };

    const result = await sendWhatsappMessageById(inserted.id);
    const success = ["accepted", "sent", "delivered", "read"].includes(result.status);
    return {
      ok: success,
      status: result.status,
      ...(result.error ? { error: result.error } : {}),
    };
  });

export const connectWhatsappAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) =>
    z
      .object({
        businessId: z.string().uuid(),
        phoneNumberId: z.string().trim().min(3).max(100),
        whatsappBusinessAccountId: z.string().trim().min(3).max(100),
        accessToken: z.string().trim().min(20).max(5000),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const { data: membership, error: memberError } = await context.supabase
      .from("business_members")
      .select("member_role")
      .eq("business_id", data.businessId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (memberError || !membership) throw new Error("You do not have access to this shop.");
    if (!["owner", "admin", "OWNER", "ADMIN"].includes(membership.member_role)) {
      throw new Error("Only the shop owner or an admin can connect WhatsApp.");
    }

    const { encryptWhatsappToken } = await import("@/lib/whatsapp-crypto.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const encrypted = encryptWhatsappToken(data.accessToken);
    const { error } = await supabaseAdmin.from("whatsapp_accounts").upsert(
      {
        business_id: data.businessId,
        phone_number_id: data.phoneNumberId,
        whatsapp_business_account_id: data.whatsappBusinessAccountId,
        display_phone_number: null,
        ...encrypted,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "business_id" },
    );
    if (error) throw new Error(error.message);

    const { syncWhatsappSetup } = await import("@/lib/whatsapp.server");
    const result = await syncWhatsappSetup(data.businessId);
    if (!result.ok) throw new Error(result.error);
    return {
      ok: true as const,
      phoneNumber: result.phoneNumber,
      templateStatus: result.templateStatus,
    };
  });

export const disconnectWhatsappAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => businessInput.parse(data))
  .handler(async ({ data, context }) => {
    const { data: membership, error: memberError } = await context.supabase
      .from("business_members")
      .select("member_role")
      .eq("business_id", data.businessId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (memberError || !membership) throw new Error("You do not have access to this shop.");
    if (!["owner", "admin", "OWNER", "ADMIN"].includes(membership.member_role)) {
      throw new Error("Only the shop owner or an admin can disconnect WhatsApp.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("whatsapp_accounts")
      .delete()
      .eq("business_id", data.businessId);
    if (error) throw new Error(error.message);
    const { error: settingsError } = await supabaseAdmin.from("whatsapp_settings").upsert(
      {
        business_id: data.businessId,
        connection_state: "not_connected",
        reminders_enabled: false,
        connected_phone_number: null,
        template_status: "NOT_CREATED",
        last_setup_error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "business_id" },
    );
    if (settingsError) throw new Error(settingsError.message);
    return { ok: true as const };
  });

const metaId = z.string().regex(/^\d{3,32}$/);
export const embeddedSignupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .discriminatedUnion("action", [
        businessInput.extend({ action: z.literal("config") }),
        businessInput.extend({
          action: z.literal("connect"),
          code: z.string().trim().min(1).max(8192),
          phoneNumberId: metaId.optional(),
          expectedNumber: z.string().regex(/^[1-9]\d{7,14}$/),
          reminderFormat: z.enum(["text", "photo"]).optional(),
          wabaId: metaId.optional(),
          coexistence: z.boolean(),
        }),
      ])
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: member, error } = await context.supabase
      .from("business_members")
      .select("member_role")
      .eq("business_id", data.businessId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error || !member || !["admin", "owner"].includes(member.member_role.toLowerCase()))
      throw Error("Only the shop owner or an admin can connect WhatsApp.");
    const { signupConfig, completeSignup, SignupError } =
      await import("@/lib/whatsapp-signup.server");
    if (data.action === "config") return { config: signupConfig() };
    try {
      return await completeSignup(data);
    } catch (error) {
      return {
        ok: false as const,
        error:
          error instanceof SignupError
            ? error.message
            : "Could not save WhatsApp setup. Ask the administrator to check the server settings.",
      };
    }
  });
