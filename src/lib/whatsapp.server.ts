import { samplePng } from "./bill-sample.server";
import { loadPhoto, verifyRecipient } from "./bill-photo.server";
import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import {
  WHATSAPP_TEMPLATE_BODY,
  WHATSAPP_TEMPLATE_LANGUAGE,
  WHATSAPP_TEMPLATE_NAME,
  PHOTO_TEMPLATE,
  buildReminderBody,
  reminderTemplateParameters,
} from "@/lib/whatsapp-shared";
import { decryptWhatsappToken } from "@/lib/whatsapp-crypto.server";

type ClaimedMessage = Database["public"]["Functions"]["claim_whatsapp_messages"]["Returns"][number];
type WhatsAppAccount = Database["public"]["Tables"]["whatsapp_accounts"]["Row"];

export type WhatsAppSendResult = { status: string; error?: string };

class PhotoError extends Error {}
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

async function selectedTemplate(id: string) {
  const { data, error } = await supabaseAdmin
    .from("whatsapp_settings")
    .select("template_name")
    .eq("business_id", id)
    .maybeSingle();
  if (error) throw Error("Could not check reminder format.");
  return data?.template_name === PHOTO_TEMPLATE ? PHOTO_TEMPLATE : WHATSAPP_TEMPLATE_NAME;
}

async function uploadSample(account: Awaited<ReturnType<typeof getAccount>>) {
  const bytes = Buffer.from(samplePng, "base64");
  const app = process.env["META_APP_ID"]?.trim();
  if (!app || !/^\d+$/.test(app))
    throw Error("Configure META_APP_ID before creating the bill photo template.");
  const session = await metaRequest<{ id: string }>(
    account,
    `/${app}/uploads?file_name=sample.png&file_type=image%2Fpng&file_length=${bytes.length}`,
    "POST",
  );
  if (!session.id?.startsWith("upload:")) throw Error("Meta could not start sample upload.");
  const res = await fetch(graphBaseUrl() + "/" + session.id, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(18000),
    headers: {
      Authorization: "OAuth " + account.accessToken,
      file_offset: "0",
      "Content-Type": "application/octet-stream",
    },
    body: bytes,
  });
  const handle = res.ok ? (await res.json()).h : null;
  if (typeof handle !== "string" || !handle) throw Error("Meta rejected the sample bill image.");
  return handle;
}
export async function photoHeader(message: ClaimedMessage, phone: string, token: string) {
  if (message.template_name !== PHOTO_TEMPLATE) return [];
  const key = {
    billId: message.bill_id,
    businessId: message.business_id,
    customerId: message.customer_id,
  };
  const blob = await loadPhoto(key);
  await verifyRecipient(key, message.recipient, message.amount_due);
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "image/jpeg");
  form.append("file", blob, "bill.jpg");
  const res = await fetch(graphBaseUrl() + "/" + encodeURIComponent(phone) + "/media", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(18000),
    headers: { Authorization: "Bearer " + token },
    body: form,
  });
  const id = res.ok ? (await res.json()).id : null;
  if (typeof id !== "string" || !/^\d+$/.test(id))
    throw Error("WhatsApp rejected the bill photo. Check the number and media permissions.");
  await verifyRecipient(key, message.recipient, message.amount_due);
  return [{ type: "header", parameters: [{ type: "image", image: { id } }] }];
}

export async function syncWhatsappSetup(
  businessId: string,
  photo?: boolean,
  verified?: { phoneNumberId: string; wabaId: string; display: string | null },
) {
  try {
    const account = await getAccount(businessId);
    const templateName =
      photo === undefined
        ? await selectedTemplate(businessId)
        : photo
          ? PHOTO_TEMPLATE
          : WHATSAPP_TEMPLATE_NAME;
    if (
      verified &&
      (account.phone_number_id !== verified.phoneNumberId ||
        account.whatsapp_business_account_id !== verified.wabaId)
    ) {
      return {
        ok: false as const,
        error: "Your shop’s WhatsApp details changed. Refresh this page.",
      };
    }
    const phone = verified
      ? { id: verified.phoneNumberId, display_phone_number: verified.display }
      : phoneSchema.parse(
          await metaRequest<unknown>(
            account,
            `/${encodeURIComponent(account.phone_number_id)}?fields=id,display_phone_number,verified_name`,
          ),
        );
    if (phone.id !== account.phone_number_id) throw Error("Check the saved WhatsApp number.");
    let templateStatus: string;
    let warning: string | null = null;
    try {
      const templates = templateSchema.parse(
        await metaRequest<unknown>(
          account,
          `/${encodeURIComponent(account.whatsapp_business_account_id)}/message_templates?name=${encodeURIComponent(templateName)}&fields=name,status,language&limit=100`,
        ),
      );
      templateStatus =
        templates.data.find(
          (item) => item.name === templateName && item.language === WHATSAPP_TEMPLATE_LANGUAGE,
        )?.status ?? "NOT_CREATED";
    } catch {
      // Manual credentials must pass their first account check. A verified
      // sender, however, should never be disconnected by a template outage.
      const stored = account.display_phone_number?.replace(/\D/g, "");
      if (!verified && (!stored || stored !== phone.display_phone_number?.replace(/\D/g, "")))
        throw Error(
          "Could not verify the reminder account. Ask the administrator to check Meta access.",
        );
      templateStatus = "UNAVAILABLE";
      warning =
        "WhatsApp is connected. Reminders are off until the template can be checked. Tap Check WhatsApp setup.";
    }
    const { error } = await supabaseAdmin.from("whatsapp_settings").upsert(
      {
        business_id: businessId,
        connection_state: "connected",
        ...(photo === undefined && !warning && !verified ? {} : { reminders_enabled: false }),
        connected_phone_number: phone.display_phone_number?.replace(/\D/g, "") || null,
        template_name: templateName,
        template_language: WHATSAPP_TEMPLATE_LANGUAGE,
        template_status: templateStatus,
        last_setup_error: warning,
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
      templateStatus,
    };
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("has not connected")
        ? "No saved number for this shop. Enter your shop number and tap Connect WhatsApp."
        : "Could not verify the saved connection. Check your internet and Facebook business access, then try again.";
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
  const templateName = await selectedTemplate(businessId);
  const payload = await metaRequest<unknown>(
    account,
    `/${encodeURIComponent(account.whatsapp_business_account_id)}/message_templates`,
    "POST",
    {
      name: templateName,
      language: WHATSAPP_TEMPLATE_LANGUAGE,
      category: "UTILITY",
      components: [
        ...(templateName === PHOTO_TEMPLATE
          ? [
              {
                type: "HEADER",
                format: "IMAGE",
                example: { header_handle: [await uploadSample(account)] },
              },
            ]
          : []),
        {
          type: "BODY",
          text:
            templateName === PHOTO_TEMPLATE
              ? "Your bill is attached. " + WHATSAPP_TEMPLATE_BODY
              : WHATSAPP_TEMPLATE_BODY,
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
      template_name: templateName,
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
    const header = await photoHeader(message, account.phone_number_id, account.accessToken).catch(
      (error) => {
        throw new PhotoError(error instanceof Error ? error.message : "Bill photo unavailable.");
      },
    );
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
            ...header,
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
        message_preview:
          message.template_name === PHOTO_TEMPLATE
            ? "[Bill photo] Your bill is attached. " + body
            : body,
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
    const status =
      error instanceof PhotoError
        ? "cancelled"
        : error instanceof WhatsAppProviderError
          ? "failed"
          : "unknown";
    const { error: updateError } = await supabaseAdmin
      .from("whatsapp_messages")
      .update({
        status,
        last_error: messageText,
        message_preview:
          message.template_name === PHOTO_TEMPLATE
            ? "[Bill photo] Your bill is attached. " + body
            : body,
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
