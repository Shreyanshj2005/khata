-- Each shop owns its WhatsApp Business account. Tokens are encrypted by the application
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
