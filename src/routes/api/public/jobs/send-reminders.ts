import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

const bodySchema = z.object({ kind: z.literal("reminders") });

export const Route = createFileRoute("/api/public/jobs/send-reminders")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;

        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success)
          return Response.json({ ok: false, error: "Invalid job body" }, { status: 400 });

        try {
          const { processWhatsappReminderBatch } = await import("@/lib/whatsapp.server");
          const { recoverWhatsappWebhookEvents } = await import("@/lib/whatsapp-webhook.server");
          const result = await processWhatsappReminderBatch();
          const recovered = await recoverWhatsappWebhookEvents(3);
          return Response.json({ ok: true, ...result, recovered });
        } catch (error) {
          console.error("WhatsApp reminder job failed:", error);
          return Response.json({ ok: false, error: "Reminder job failed" }, { status: 500 });
        }
      },
    },
  },
});
