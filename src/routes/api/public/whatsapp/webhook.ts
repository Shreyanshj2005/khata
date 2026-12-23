import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";

import type { Json } from "@/integrations/supabase/types";

function validSignature(rawBody: Buffer, signature: string | null, appSecret: string) {
  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const supplied = Buffer.from(signature.slice(7), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export const Route = createFileRoute("/api/public/whatsapp/webhook")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge");
        const expected = process.env["META_WEBHOOK_VERIFY_TOKEN"];
        if (mode === "subscribe" && expected && token === expected && challenge) {
          return new Response(challenge, {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        return new Response("Forbidden", { status: 403 });
      },
      POST: async ({ request }) => {
        const appSecret = process.env["META_APP_SECRET"];
        if (!appSecret) return new Response("WhatsApp webhook is not configured", { status: 500 });
        const rawBody = Buffer.from(await request.arrayBuffer());
        if (!validSignature(rawBody, request.headers.get("x-hub-signature-256"), appSecret)) {
          return new Response("Invalid signature", { status: 401 });
        }
        let payload: unknown;
        try {
          payload = JSON.parse(rawBody.toString("utf8"));
        } catch {
          return new Response("Invalid JSON", { status: 400 });
        }

        if (
          !payload ||
          typeof payload !== "object" ||
          !("entry" in payload) ||
          !Array.isArray(payload.entry)
        )
          return new Response("Invalid event", { status: 400 });
        const deliveryId = createHash("sha256").update(rawBody).digest("hex");
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error: insertError } = await supabaseAdmin.from("whatsapp_webhook_events").upsert(
          {
            delivery_id: deliveryId,
            event: "whatsapp.status",
            payload: payload as NonNullable<Json>,
          },
          { onConflict: "delivery_id", ignoreDuplicates: true },
        );
        if (insertError) return new Response("Could not store webhook", { status: 500 });
        const { data: stored, error: readError } = await supabaseAdmin
          .from("whatsapp_webhook_events")
          .select("id, processed_at")
          .eq("delivery_id", deliveryId)
          .maybeSingle();
        if (readError || !stored) return new Response("Could not read webhook", { status: 500 });
        if (stored.processed_at) return Response.json({ ok: true });
        try {
          const webhook = await import("@/lib/whatsapp-webhook.server");
          await webhook.processWhatsappWebhookEvent(stored.id);
          return Response.json({ ok: true });
        } catch (error) {
          console.error("Meta WhatsApp webhook processing failed:", error);
          return new Response("Could not process webhook", { status: 500 });
        }
      },
    },
  },
});
