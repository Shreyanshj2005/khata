REVOKE ALL ON FUNCTION public.normalize_whatsapp_number(text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_due_whatsapp_reminders() FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_whatsapp_messages(integer, uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_whatsapp_status(text, text, timestamptz, jsonb, text) FROM anon, authenticated;

CREATE POLICY "Deny browser access to WhatsApp webhook inbox" ON public.whatsapp_webhook_events
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "Deny browser access to WhatsApp inbound messages" ON public.whatsapp_inbound_messages
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);