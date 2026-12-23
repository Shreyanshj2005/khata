import { z } from "zod";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { normalizeWhatsappNumber } from "@/lib/whatsapp-shared";

const statusSchema = z
  .object({
    id: z.string(),
    status: z.string(),
    timestamp: z.string().optional(),
    errors: z.array(z.unknown()).optional(),
  })
  .loose();

const inboundMessageSchema = z
  .object({
    id: z.string(),
    from: z.string(),
    type: z.string(),
    timestamp: z.string().optional(),
    text: z.object({ body: z.string() }).optional(),
  })
  .loose();

const changeSchema = z
  .object({
    field: z.string().optional(),
    value: z.unknown(),
  })
  .loose();

const payloadSchema = z
  .object({
    entry: z.array(z.object({ changes: z.array(changeSchema).default([]) }).loose()).default([]),
  })
  .loose();

function valuesFromPayload(
  payload: unknown,
): { field: string | undefined; value: unknown; whatsappBusinessAccountId?: string }[] {
  const parsed = payloadSchema.parse(payload);
  return parsed.entry.flatMap((entry) =>
    entry.changes.map((change) => {
      const whatsappBusinessAccountId = (entry as { id?: string }).id;
      return {
        value: change.value,
        field: change.field,
        ...(whatsappBusinessAccountId ? { whatsappBusinessAccountId } : {}),
      };
    }),
  );
}

function providerTimestamp(timestamp: string | undefined, fallback: string): string {
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || seconds <= 0) return fallback;
  return new Date(seconds * 1000).toISOString();
}

async function applyStatusValue(
  value: unknown,
  deliveryId: string,
  receivedAt: string,
): Promise<boolean> {
  const parsed = z
    .object({ statuses: z.array(statusSchema).default([]) })
    .loose()
    .parse(value);
  let waiting = false;
  for (const status of parsed.statuses) {
    if (!["accepted", "sent", "delivered", "read", "failed"].includes(status.status)) continue;
    const { data: applied, error } = await supabaseAdmin.rpc("apply_whatsapp_status", {
      p_provider_message_id: status.id,
      p_status: status.status,
      p_provider_timestamp: providerTimestamp(status.timestamp, receivedAt),
      p_errors: (status.errors ?? []) as NonNullable<Json>,
      p_delivery_id: deliveryId,
    });
    if (error) throw new Error(error.message);
    if (!applied) waiting = true;
  }
  return waiting;
}

async function storeInboundMessages(value: unknown, receivedAt: string) {
  const parsed = z
    .object({ messages: z.array(inboundMessageSchema).default([]) })
    .loose()
    .parse(value);
  for (const message of parsed.messages) {
    const { error } = await supabaseAdmin.from("whatsapp_inbound_messages").upsert(
      {
        provider_message_id: message.id,
        from_number: message.from,
        message_type: message.type,
        body: message.text?.body ?? null,
        payload: message as NonNullable<Json>,
        received_at: providerTimestamp(message.timestamp, receivedAt),
      },
      { onConflict: "provider_message_id", ignoreDuplicates: true },
    );
    if (error) throw new Error(error.message);
  }
}

async function updateTemplateStatus(value: unknown, whatsappBusinessAccountId?: string) {
  const parsed = z
    .object({ event: z.string(), message_template_name: z.string() })
    .loose()
    .parse(value);
  if (!whatsappBusinessAccountId) return;
  const { data: accounts, error: accountsError } = await supabaseAdmin
    .from("whatsapp_accounts")
    .select("business_id")
    .eq("whatsapp_business_account_id", whatsappBusinessAccountId);
  if (accountsError) throw new Error(accountsError.message);
  const rejected = parsed.event === "REJECTED";
  for (const account of accounts ?? []) {
    const { error } = await supabaseAdmin
      .from("whatsapp_settings")
      .update({
        template_status: parsed.event,
        ...(rejected ? { reminders_enabled: false } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("business_id", account.business_id)
      .eq("template_name", parsed.message_template_name);
    if (error) throw new Error(error.message);
  }
}

async function updateAccountState(value: unknown, waba?: string) {
  if (!waba) return;
  const { data, error: readError } = await supabaseAdmin
    .from("whatsapp_accounts")
    .select("business_id")
    .eq("whatsapp_business_account_id", waba);
  if (readError) throw new Error(readError.message);
  if (!data?.length) return;
  const ids = data.map((a) => a.business_id);
  const parsed = z
    .object({
      event: z.string(),
      phone_number: z.string().optional(),
      ban_info: z.object({ waba_ban_state: z.string().optional() }).optional(),
    })
    .loose()
    .parse(value);

  const disabled =
    ["PARTNER_REMOVED", "PARTNER_APP_UNINSTALLED", "ACCOUNT_OFFBOARDED"].includes(parsed.event) ||
    (parsed.event === "DISABLED_UPDATE" && parsed.ban_info?.waba_ban_state === "DISABLE");
  if (disabled) {
    const { error } = await supabaseAdmin
      .from("whatsapp_settings")
      .update({
        connection_state: "disabled",
        reminders_enabled: false,
        updated_at: new Date().toISOString(),
      })
      .in("business_id", ids)
      .neq("connection_state", "not_connected");
    if (error) throw new Error(error.message);
  }

  if (parsed.event === "ACCOUNT_DELETED" && parsed.phone_number) {
    const { error } = await supabaseAdmin
      .from("whatsapp_settings")
      .update({
        connection_state: "disabled",
        reminders_enabled: false,
        updated_at: new Date().toISOString(),
      })
      .in("business_id", ids)
      .eq("connected_phone_number", normalizeWhatsappNumber(parsed.phone_number));
    if (error) throw new Error(error.message);
  }

  if (parsed.event === "ACCOUNT_RECONNECTED") {
    const { error } = await supabaseAdmin
      .from("whatsapp_settings")
      .update({ connection_state: "connected", updated_at: new Date().toISOString() })
      .in("business_id", ids)
      .eq("connection_state", "disabled");
    if (error) throw new Error(error.message);
  }
}

async function processPayload(
  event: string,
  payload: unknown,
  deliveryId: string,
  receivedAt: string,
) {
  const values = valuesFromPayload(payload);
  let waiting = false;
  for (const item of values) {
    const value = item.value;
    if (event === "whatsapp.status") {
      if (item.field === "account_update") {
        await updateAccountState(value, item.whatsappBusinessAccountId);
        continue;
      }
      if (item.field === "messages") await storeInboundMessages(value, receivedAt);
      waiting = (await applyStatusValue(value, deliveryId, receivedAt)) || waiting;
      const templateUpdate = z
        .object({ event: z.string(), message_template_name: z.string() })
        .loose()
        .safeParse(value);
      if (templateUpdate.success) await updateTemplateStatus(value, item.whatsappBusinessAccountId);
    } else if (event === "whatsapp.message") {
      await storeInboundMessages(value, receivedAt);
    } else if (event === "whatsapp.template_status") {
      await updateTemplateStatus(value, item.whatsappBusinessAccountId);
    } else if (event === "whatsapp.account_update") {
      await updateAccountState(value, item.whatsappBusinessAccountId);
    }
  }
  return waiting;
}

async function finishEvent(eventId: string, waiting: boolean, attempts: number) {
  const { error } = await supabaseAdmin
    .from("whatsapp_webhook_events")
    .update(
      waiting
        ? {
            processing_error: "Waiting for the outbound message ID.",
            attempts: attempts + 1,
            next_retry_at: new Date(Date.now() + 5 * 60_000).toISOString(),
          }
        : { processed_at: new Date().toISOString(), processing_error: null },
    )
    .eq("id", eventId);
  if (error) throw new Error(error.message);
}

async function failEvent(eventId: string, error: unknown) {
  const message = error instanceof Error ? error.message : "Could not process WhatsApp event.";
  const { data: current } = await supabaseAdmin
    .from("whatsapp_webhook_events")
    .select("attempts")
    .eq("id", eventId)
    .maybeSingle();
  const attempts = (current?.attempts ?? 0) + 1;
  await supabaseAdmin
    .from("whatsapp_webhook_events")
    .update({
      attempts,
      processing_error: message,
      next_retry_at: new Date(Date.now() + Math.min(60, attempts * 5) * 60_000).toISOString(),
    })
    .eq("id", eventId);
}

export async function processWhatsappWebhookEvent(
  eventId: string,
): Promise<"processed" | "waiting"> {
  const { data: event, error } = await supabaseAdmin
    .from("whatsapp_webhook_events")
    .select("*")
    .eq("id", eventId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!event || event.processed_at) return "processed";

  try {
    const waiting = await processPayload(
      event.event,
      event.payload,
      event.delivery_id,
      event.received_at,
    );
    await finishEvent(event.id, waiting, event.attempts);
    return waiting ? "waiting" : "processed";
  } catch (processingError) {
    await failEvent(event.id, processingError);
    throw processingError;
  }
}

export async function recoverWhatsappWebhookEvents(limit = 3, excludeId?: string) {
  let query = supabaseAdmin
    .from("whatsapp_webhook_events")
    .select("id")
    .is("processed_at", null)
    .lte("next_retry_at", new Date().toISOString())
    .order("next_retry_at", { ascending: true })
    .order("received_at", { ascending: true })
    .limit(limit);
  if (excludeId) query = query.neq("id", excludeId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);

  let recovered = 0;
  for (const row of data ?? []) {
    try {
      await processWhatsappWebhookEvent(row.id);
      recovered += 1;
    } catch (error) {
      console.error("WhatsApp webhook recovery failed:", error);
    }
  }
  return recovered;
}

export async function reconcileWhatsappCallbacksForMessage(providerMessageId: string) {
  const { data, error } = await supabaseAdmin
    .from("whatsapp_webhook_events")
    .select("id")
    .eq("event", "whatsapp.status")
    .is("processed_at", null)
    .order("received_at", { ascending: true })
    .limit(20);
  if (error) throw new Error(error.message);

  for (const row of data ?? []) {
    const { data: event } = await supabaseAdmin
      .from("whatsapp_webhook_events")
      .select("payload, delivery_id, received_at")
      .eq("id", row.id)
      .maybeSingle();
    if (!event) continue;
    const values = valuesFromPayload(event.payload);
    const applies = values.some(({ value }) => {
      const parsed = z
        .object({ statuses: z.array(statusSchema).default([]) })
        .loose()
        .safeParse(value);
      return (
        parsed.success && parsed.data.statuses.some((status) => status.id === providerMessageId)
      );
    });
    if (applies) await processWhatsappWebhookEvent(row.id);
  }
}
