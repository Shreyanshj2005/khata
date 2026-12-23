import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import {
  WHATSAPP_TEMPLATE_BODY,
  WHATSAPP_TEMPLATE_LANGUAGE,
  WHATSAPP_TEMPLATE_NAME,
  buildReminderBody,
  reminderTemplateParameters,
} from "@/lib/whatsapp-shared";
import { decryptWhatsappToken } from "@/lib/whatsapp-crypto.server";

type ClaimedMessage = Database["public"]["Functions"]["claim_whatsapp_messages"]["Returns"][number];
type WhatsAppAccount = Database["public"]["Tables"]["whatsapp_accounts"]["Row"];

export type WhatsAppSendResult = { status: string; error?: string };

class WhatsAppProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WhatsAppProviderError";
  }
}

function graphBaseUrl() {
  const version = process.env["META_GRAPH_API_VERSION"] || "v23.0";
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("META_GRAPH_API_VERSION must look like v23.0.");
  return `https://graph.facebook.com/${version}`;
}

async function getAccount(businessId: string) {
  const { data, error } = await supabaseAdmin
    .from("whatsapp_accounts")
    .select("*")
    .eq("business_id", businessId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("This shop has not connected its own WhatsApp Business account yet.");
  return { ...data, accessToken: decryptWhatsappToken(data) };
}

async function metaRequest<T>(
  account: WhatsAppAccount & { accessToken?: string },
  path: string,
  method: "GET" | "POST" = "GET",
  body?: unknown,
): Promise<T> {
  const token = account.accessToken ?? decryptWhatsappToken(account);
  const response = await fetch(`${graphBaseUrl()}${path}`, {
    method,
    signal: AbortSignal.timeout(12000),
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let payload: unknown = {};
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    payload = { message: raw };
  }
  if (!response.ok) {
    const errorObject = (payload as { error?: { message?: string } })?.error;
    throw new WhatsAppProviderError(
      errorObject?.message || `Meta WhatsApp API returned HTTP ${response.status}.`,
    );
  }
  return payload as T;
}

const phoneSchema = z
  .object({
    id: z.string(),
    display_phone_number: z.string().optional(),
    verified_name: z.string().optional(),
  })
  .passthrough();
const templateSchema = z
  .object({
    data: z
      .array(z.object({ name: z.string(), status: z.string(), language: z.string() }).passthrough())
      .default([]),
  })
  .passthrough();
const sendSchema = z
  .object({ messages: z.array(z.object({ id: z.string() }).passthrough()).min(1) })
  .passthrough();

export async function syncWhatsappSetup(businessId: string) {
  try {
    const account = await getAccount(businessId);
    const [phonePayload, templatePayload] = await Promise.all([
      metaRequest<unknown>(
        account,
        `/${encodeURIComponent(account.phone_number_id)}?fields=id,display_phone_number,verified_name`,
      ),
      metaRequest<unknown>(
        account,
        `/${encodeURIComponent(account.whatsapp_business_account_id)}/message_templates?name=${encodeURIComponent(WHATSAPP_TEMPLATE_NAME)}&fields=name,status,language&limit=100`,
      ),
    ]);
    const phone = phoneSchema.parse(phonePayload);
    const templates = templateSchema.parse(templatePayload);
    const template = templates.data.find(
      (item) =>
        item.name === WHATSAPP_TEMPLATE_NAME && item.language === WHATSAPP_TEMPLATE_LANGUAGE,
    );
    const { error } = await supabaseAdmin.from("whatsapp_settings").upsert(
      {
        business_id: businessId,
        connection_state: "connected",
        connected_phone_number: phone.display_phone_number?.replace(/\D/g, "") || null,
        template_name: WHATSAPP_TEMPLATE_NAME,
        template_language: WHATSAPP_TEMPLATE_LANGUAGE,
        template_status: template?.status ?? "NOT_CREATED",
        last_setup_error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "business_id" },
    );
    if (error) throw new Error(error.message);
    await supabaseAdmin
      .from("whatsapp_accounts")
      .update({
        display_phone_number: phone.display_phone_number ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("business_id", businessId);
    return {
      ok: true as const,
      connectionState: "connected",
      phoneNumber: phone.display_phone_number ?? null,
      templateStatus: template?.status ?? "NOT_CREATED",
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not check the WhatsApp account.";
    await supabaseAdmin.from("whatsapp_settings").upsert(
      {
        business_id: businessId,
        connection_state: "setup_required",
        reminders_enabled: false,
        last_setup_error: message,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "business_id" },
    );
    return { ok: false as const, error: message };
  }
}

export async function createWhatsappReminderTemplate(businessId: string) {
  const account = await getAccount(businessId);
  const payload = await metaRequest<unknown>(
    account,
    `/${encodeURIComponent(account.whatsapp_business_account_id)}/message_templates`,
    "POST",
    {
      name: WHATSAPP_TEMPLATE_NAME,
      language: WHATSAPP_TEMPLATE_LANGUAGE,
      category: "UTILITY",
      components: [
        {
          type: "BODY",
          text: WHATSAPP_TEMPLATE_BODY,
          example: {
            body_text: [
              ["Ramesh Kumar", "Sharma General Store", "500.00", "BILL-0001", "18 Dec 2026"],
            ],
          },
        },
      ],
    },
  );
  const result = z
    .object({ id: z.string().optional(), status: z.string().optional() })
    .passthrough()
    .parse(payload);
  const { error } = await supabaseAdmin.from("whatsapp_settings").upsert(
    {
      business_id: businessId,
      template_name: WHATSAPP_TEMPLATE_NAME,
      template_language: WHATSAPP_TEMPLATE_LANGUAGE,
      template_status: result.status ?? "PENDING",
      last_setup_error: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "business_id" },
  );
  if (error) throw new Error(error.message);
  return { ok: true as const, templateStatus: result.status ?? "PENDING" };
}

function retryDate(attempts: number): string {
  return new Date(Date.now() + Math.min(60, 2 ** Math.max(1, attempts)) * 60_000).toISOString();
}

async function sendClaimedMessage(message: ClaimedMessage): Promise<WhatsAppSendResult> {
  const body = buildReminderBody({
    customerName: message.customer_name,
    businessName: message.business_name,
    amountDue: message.amount_due,
    billNumber: message.bill_number,
    dueDate: message.due_date,
  });
  try {
    const account = await getAccount(message.business_id);
    const payload = await metaRequest<unknown>(
      account,
      `/${encodeURIComponent(account.phone_number_id)}/messages`,
      "POST",
      {
        messaging_product: "whatsapp",
        to: message.recipient,
        type: "template",
        template: {
          name: message.template_name,
          language: { code: message.template_language },
          components: [
            {
              type: "body",
              parameters: reminderTemplateParameters({
                customerName: message.customer_name,
                businessName: message.business_name,
                amountDue: message.amount_due,
                billNumber: message.bill_number,
                dueDate: message.due_date,
              }),
            },
          ],
        },
      },
    );
    const parsed = sendSchema.safeParse(payload);
    const providerMessageId = parsed.success ? parsed.data.messages[0]?.id : undefined;
    if (!providerMessageId)
      throw new Error(
        "Meta returned no WhatsApp message ID; check the account and template status.",
      );
    const { error } = await supabaseAdmin
      .from("whatsapp_messages")
      .update({
        provider_message_id: providerMessageId,
        status: "accepted",
        accepted_at: new Date().toISOString(),
        message_preview: body,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", message.id);
    if (error) throw new Error(error.message);
    try {
      const { reconcileWhatsappCallbacksForMessage } =
        await import("@/lib/whatsapp-webhook.server");
      await reconcileWhatsappCallbacksForMessage(providerMessageId);
    } catch (reconcileError) {
      console.error("WhatsApp callback reconciliation will be retried:", reconcileError);
    }
    return { status: "accepted" };
  } catch (error) {
    const messageText = error instanceof Error ? error.message : "WhatsApp sending failed.";
    const status = error instanceof WhatsAppProviderError ? "failed" : "unknown";
    const { error: updateError } = await supabaseAdmin
      .from("whatsapp_messages")
      .update({
        status,
        last_error: messageText,
        message_preview: body,
        next_attempt_at: retryDate(1),
        updated_at: new Date().toISOString(),
      })
      .eq("id", message.id);
    if (updateError) console.error("Could not record WhatsApp send failure:", updateError.message);
    return { status, error: messageText };
  }
}

export async function sendWhatsappMessageById(messageId: string): Promise<WhatsAppSendResult> {
  const { data, error } = await supabaseAdmin.rpc("claim_whatsapp_messages", {
    p_limit: 1,
    p_message_id: messageId,
  });
  if (error) {
    await supabaseAdmin
      .from("whatsapp_messages")
      .update({
        status: "unknown",
        last_error: error.message,
        updated_at: new Date().toISOString(),
      })
      .eq("id", messageId)
      .is("provider_message_id", null);
    return { status: "unknown", error: error.message };
  }
  const claimed = data?.[0];
  if (!claimed) {
    const { data: current, error: readError } = await supabaseAdmin
      .from("whatsapp_messages")
      .select("status, last_error")
      .eq("id", messageId)
      .maybeSingle();
    if (readError) return { status: "failed", error: readError.message };
    return {
      status: current?.status ?? "pending",
      ...(current?.last_error ? { error: current.last_error } : {}),
    };
  }
  return sendClaimedMessage(claimed);
}

export async function processWhatsappReminderBatch() {
  const { data: queued, error: queueError } = await supabaseAdmin.rpc(
    "queue_due_whatsapp_reminders",
  );
  if (queueError) throw new Error(queueError.message);
  const { data: claimed, error: claimError } = await supabaseAdmin.rpc("claim_whatsapp_messages", {
    p_limit: 3,
  });
  if (claimError) throw new Error(claimError.message);
  const results = await Promise.all((claimed ?? []).map(sendClaimedMessage));
  return { queued: queued ?? 0, processed: results.length, results };
}
