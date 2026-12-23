begin;
CREATE TABLE public.whatsapp_settings (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  reminders_enabled boolean NOT NULL DEFAULT false,
  template_name text NOT NULL DEFAULT 'khata_payment_reminder',
  template_language text NOT NULL DEFAULT 'en_US',
  template_status text NOT NULL DEFAULT 'NOT_CREATED',
  connection_state text NOT NULL DEFAULT 'not_connected',
  connected_phone_number text,
  last_setup_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.whatsapp_settings TO authenticated;
GRANT ALL ON public.whatsapp_settings TO service_role;
ALTER TABLE public.whatsapp_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members can view WhatsApp settings" ON public.whatsapp_settings
  FOR SELECT TO authenticated USING (public.is_business_member(business_id));
CREATE POLICY "Members can create WhatsApp settings" ON public.whatsapp_settings
  FOR INSERT TO authenticated WITH CHECK (public.is_business_member(business_id));
CREATE POLICY "Members can update WhatsApp settings" ON public.whatsapp_settings
  FOR UPDATE TO authenticated USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));

CREATE TABLE public.whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  bill_id uuid REFERENCES public.bills(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('before_due', 'due_today', 'overdue', 'manual')),
  dedupe_key text NOT NULL UNIQUE,
  recipient text NOT NULL,
  message_preview text NOT NULL,
  provider_message_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'accepted', 'sent', 'delivered', 'read', 'failed', 'unknown', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  status_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  accepted_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX whatsapp_messages_business_created_idx ON public.whatsapp_messages (business_id, created_at DESC, id);
CREATE INDEX whatsapp_messages_customer_created_idx ON public.whatsapp_messages (customer_id, created_at DESC, id);
CREATE INDEX whatsapp_messages_bill_idx ON public.whatsapp_messages (bill_id);
CREATE INDEX whatsapp_messages_queue_idx ON public.whatsapp_messages (status, next_attempt_at, created_at, id);
CREATE UNIQUE INDEX whatsapp_messages_provider_id_idx ON public.whatsapp_messages (provider_message_id) WHERE provider_message_id IS NOT NULL;

GRANT SELECT ON public.whatsapp_messages TO authenticated;
GRANT ALL ON public.whatsapp_messages TO service_role;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members can view WhatsApp messages" ON public.whatsapp_messages
  FOR SELECT TO authenticated USING (public.is_business_member(business_id));

CREATE TABLE public.whatsapp_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id text NOT NULL UNIQUE,
  event text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  processing_error text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_retry_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX whatsapp_webhook_events_pending_idx ON public.whatsapp_webhook_events (next_retry_at, received_at, id) WHERE processed_at IS NULL;
GRANT ALL ON public.whatsapp_webhook_events TO service_role;
ALTER TABLE public.whatsapp_webhook_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.whatsapp_inbound_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_message_id text NOT NULL UNIQUE,
  from_number text NOT NULL,
  message_type text NOT NULL,
  body text,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX whatsapp_inbound_messages_from_idx ON public.whatsapp_inbound_messages (from_number, received_at DESC);
GRANT ALL ON public.whatsapp_inbound_messages TO service_role;
ALTER TABLE public.whatsapp_inbound_messages ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.normalize_whatsapp_number(raw text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH cleaned AS (
    SELECT regexp_replace(coalesce(raw, ''), '[^0-9]', '', 'g') AS digits
  )
  SELECT CASE WHEN length(digits) = 10 THEN '91' || digits ELSE digits END FROM cleaned;
$$;

CREATE OR REPLACE FUNCTION public.queue_due_whatsapp_reminders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  queued_count integer;
BEGIN
  INSERT INTO public.whatsapp_messages (
    business_id, customer_id, bill_id, kind, dedupe_key, recipient, message_preview
  )
  SELECT
    b.business_id,
    b.customer_id,
    b.id,
    stage.kind,
    'auto:' || b.id::text || ':' || stage.kind,
    public.normalize_whatsapp_number(coalesce(nullif(c.whatsapp_number, ''), c.mobile)),
    'Payment reminder for ' || c.name || ' · ' || b.bill_number
  FROM public.whatsapp_settings s
  JOIN public.bill_balances bb ON bb.business_id = s.business_id
  JOIN public.bills b ON b.id = bb.bill_id
  JOIN public.customers c ON c.id = b.customer_id
  CROSS JOIN LATERAL (VALUES
    ('before_due'::text),
    ('due_today'::text),
    ('overdue'::text)
  ) AS stage(kind)
  WHERE s.reminders_enabled
    AND s.connection_state = 'connected'
    AND s.template_status = 'APPROVED'
    AND bb.balance_due > 0
    AND b.due_date IS NOT NULL
    AND length(public.normalize_whatsapp_number(coalesce(nullif(c.whatsapp_number, ''), c.mobile))) BETWEEN 8 AND 15
    AND (
      (stage.kind = 'before_due' AND b.due_date = ((now() AT TIME ZONE 'Asia/Kolkata')::date + 1))
      OR (stage.kind = 'due_today' AND b.due_date = (now() AT TIME ZONE 'Asia/Kolkata')::date)
      OR (stage.kind = 'overdue' AND b.due_date = ((now() AT TIME ZONE 'Asia/Kolkata')::date - 1))
    )
  ON CONFLICT (dedupe_key) DO NOTHING;

  GET DIAGNOSTICS queued_count = ROW_COUNT;
  RETURN queued_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_whatsapp_messages(p_limit integer DEFAULT 3, p_message_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  business_id uuid,
  customer_id uuid,
  bill_id uuid,
  kind text,
  recipient text,
  amount_due numeric,
  bill_number text,
  due_date date,
  customer_name text,
  business_name text,
  template_name text,
  template_language text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_limit < 1 OR p_limit > 3 THEN
    RAISE EXCEPTION 'Batch size must be between 1 and 3';
  END IF;

  UPDATE public.whatsapp_messages
  SET status = 'unknown', last_error = 'Sending was interrupted; review before retrying.', updated_at = now()
  WHERE status = 'sending'
    AND provider_message_id IS NULL
    AND claimed_at < now() - interval '10 minutes';

  UPDATE public.whatsapp_messages m
  SET status = 'cancelled', last_error = 'Bill settled before sending.', updated_at = now()
  FROM public.bill_balances bb
  WHERE m.bill_id = bb.bill_id
    AND bb.balance_due <= 0
    AND m.status IN ('pending', 'failed')
    AND m.provider_message_id IS NULL;

  RETURN QUERY
  WITH candidates AS (
    SELECT m.id
    FROM public.whatsapp_messages m
    JOIN public.whatsapp_settings s ON s.business_id = m.business_id
    JOIN public.bill_balances bb ON bb.bill_id = m.bill_id
    WHERE (p_message_id IS NULL OR m.id = p_message_id)
      AND (
        m.status = 'pending'
        OR (m.status = 'failed' AND m.provider_message_id IS NULL AND m.attempts < 5 AND m.next_attempt_at <= now())
      )
      AND (m.kind = 'manual' OR s.reminders_enabled)
      AND s.connection_state = 'connected'
      AND s.template_status = 'APPROVED'
      AND bb.balance_due > 0
    ORDER BY m.created_at, m.id
    FOR UPDATE OF m SKIP LOCKED
    LIMIT p_limit
  ), claimed AS (
    UPDATE public.whatsapp_messages m
    SET status = 'sending', attempts = m.attempts + 1, claimed_at = now(), updated_at = now()
    FROM candidates c
    WHERE m.id = c.id
    RETURNING m.*
  )
  SELECT
    m.id, m.business_id, m.customer_id, m.bill_id, m.kind, m.recipient,
    bb.balance_due, b.bill_number, b.due_date, c.name, biz.name,
    s.template_name, s.template_language
  FROM claimed m
  JOIN public.whatsapp_settings s ON s.business_id = m.business_id
  JOIN public.bill_balances bb ON bb.bill_id = m.bill_id
  JOIN public.bills b ON b.id = m.bill_id
  JOIN public.customers c ON c.id = m.customer_id
  JOIN public.businesses biz ON biz.id = m.business_id
  ORDER BY m.created_at, m.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_whatsapp_status(
  p_provider_message_id text,
  p_status text,
  p_provider_timestamp timestamptz,
  p_errors jsonb DEFAULT '[]'::jsonb,
  p_delivery_id text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_status text;
  resolved_status text;
  current_rank integer;
  incoming_rank integer;
BEGIN
  IF p_status NOT IN ('accepted', 'sent', 'delivered', 'read', 'failed') THEN
    RAISE EXCEPTION 'Unsupported WhatsApp status: %', p_status;
  END IF;

  SELECT status INTO current_status
  FROM public.whatsapp_messages
  WHERE provider_message_id = p_provider_message_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  incoming_rank := CASE p_status
    WHEN 'accepted' THEN 1 WHEN 'sent' THEN 2 WHEN 'failed' THEN 3
    WHEN 'delivered' THEN 4 WHEN 'read' THEN 5 ELSE 0 END;
  current_rank := CASE current_status
    WHEN 'accepted' THEN 1 WHEN 'sent' THEN 2 WHEN 'failed' THEN 3
    WHEN 'delivered' THEN 4 WHEN 'read' THEN 5 ELSE 0 END;
  resolved_status := CASE WHEN incoming_rank >= current_rank THEN p_status ELSE current_status END;

  UPDATE public.whatsapp_messages
  SET
    status = resolved_status,
    accepted_at = CASE WHEN p_status = 'accepted' AND accepted_at IS NULL THEN p_provider_timestamp ELSE accepted_at END,
    sent_at = CASE WHEN p_status = 'sent' AND sent_at IS NULL THEN p_provider_timestamp ELSE sent_at END,
    delivered_at = CASE WHEN p_status = 'delivered' AND delivered_at IS NULL THEN p_provider_timestamp ELSE delivered_at END,
    read_at = CASE WHEN p_status = 'read' AND read_at IS NULL THEN p_provider_timestamp ELSE read_at END,
    failed_at = CASE WHEN p_status = 'failed' AND failed_at IS NULL THEN p_provider_timestamp ELSE failed_at END,
    last_error = CASE WHEN p_status = 'failed' THEN p_errors::text ELSE last_error END,
    status_history = status_history || jsonb_build_array(jsonb_build_object(
      'status', p_status,
      'provider_timestamp', p_provider_timestamp,
      'delivery_id', p_delivery_id,
      'errors', p_errors
    )),
    updated_at = now()
  WHERE provider_message_id = p_provider_message_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_whatsapp_number(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.queue_due_whatsapp_reminders() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_whatsapp_messages(integer, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_whatsapp_status(text, text, timestamptz, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.normalize_whatsapp_number(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_due_whatsapp_reminders() TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_messages(integer, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_whatsapp_status(text, text, timestamptz, jsonb, text) TO service_role;REVOKE ALL ON FUNCTION public.normalize_whatsapp_number(text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_due_whatsapp_reminders() FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_whatsapp_messages(integer, uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_whatsapp_status(text, text, timestamptz, jsonb, text) FROM anon, authenticated;

CREATE POLICY "Deny browser access to WhatsApp webhook inbox" ON public.whatsapp_webhook_events
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "Deny browser access to WhatsApp inbound messages" ON public.whatsapp_inbound_messages
  FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);-- Each shop owns its WhatsApp Business account. Tokens are encrypted by the application
-- using WHATSAPP_TOKEN_ENCRYPTION_KEY before being written to this service-role-only table.
CREATE TABLE IF NOT EXISTS public.whatsapp_accounts (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  whatsapp_business_account_id text NOT NULL,
  encrypted_access_token text NOT NULL,
  token_iv text NOT NULL,
  token_auth_tag text NOT NULL,
  display_phone_number text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.whatsapp_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_accounts FROM anon, authenticated;
GRANT ALL ON public.whatsapp_accounts TO service_role;

-- Existing WhatsApp settings are visible to shop members; never put access tokens there.
COMMENT ON TABLE public.whatsapp_accounts IS 'Encrypted per-business Meta WhatsApp credentials. Service-role access only.';
commit;
