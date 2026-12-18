# Digital Udhaar Khata

A lightweight, multi-business digital credit ledger for Indian shops. It uses React, TanStack Start, Supabase Auth/Postgres and the official Meta WhatsApp Cloud API. Each shop connects its own WhatsApp Business account; there is no shared sender number.

## Core features

- Email sign-up/sign-in and first-shop setup.
- Business-isolated customers and balances.
- Customer khata, bill creation, partial/full payment recording.
- Dashboard totals, due-today and overdue summaries.
- WhatsApp reminder queue, manual reminders and delivery history.
- Per-business WhatsApp account credentials encrypted server-side.

## Local setup

1. Install Node.js 22 LTS or newer.
2. Copy `.env.example` to `.env` and fill in the Supabase values.
3. Keep `SUPABASE_SERVICE_ROLE_KEY`, Meta secrets, token encryption key and cron secret server-side only. Never use a `VITE_` prefix for them.
4. Apply `drizzle/migrations/0002_per_business_whatsapp_accounts.sql` in the Supabase SQL Editor (existing core schema and WhatsApp reminder migrations must already be applied).
5. Install and run:

   ```bash
   npm install
   npm run dev
   ```

## WhatsApp setup per shop

Each shop owner/admin opens **Reminders → WhatsApp Business setup** and enters:

- Meta Phone Number ID
- WhatsApp Business Account ID (WABA ID)
- A long-lived System User access token with the required WhatsApp permissions

The token is encrypted with AES-256-GCM using `WHATSAPP_TOKEN_ENCRYPTION_KEY` before it is stored in the service-role-only `whatsapp_accounts` table. The browser never reads this table or receives the saved token. Generate a random 32-byte key and encode it as 64 hexadecimal characters.

The Meta app must have WhatsApp product/webhooks configured. Set the webhook callback URL to `https://YOUR_DOMAIN/api/public/whatsapp/webhook`, the verify token to `META_WEBHOOK_VERIFY_TOKEN`, and subscribe the app to WhatsApp message/status and message-template status events. Set `META_APP_SECRET` to the Meta app secret. Confirm the Graph API version in `META_GRAPH_API_VERSION` is currently supported by Meta before deployment.

The shop must create/approve the `khata_payment_reminder` Utility template before enabling automation. Meta approval and an actual connected business number are external prerequisites; the application cannot bypass them.

## Automatic reminder scheduling

The app exposes `POST /api/public/jobs/send-reminders`. Configure a Hostinger Cron Job to call it at least hourly (preferably every 15 minutes):

```bash
curl -fsS -X POST 'https://YOUR_DOMAIN/api/public/jobs/send-reminders' \
  -H 'Authorization: Bearer YOUR_REMINDER_CRON_SECRET' \
  -H 'Content-Type: application/json' \
  --data '{"kind":"reminders"}'
```

Set the same random value in `REMINDER_CRON_SECRET`. The job queues reminders idempotently, claims a small batch and sends through the WhatsApp account belonging to each bill's business.

## Build and Hostinger deployment

This is a TanStack Start application with server functions, webhook endpoints and scheduled-job endpoints. It is **not a static-only `dist` website**. Deploy it using a Hostinger plan that supports Node.js applications:

```bash
npm install
npm run build
npm run start
```

The Node.js app startup file is `.output/server/index.mjs` (the `start` script launches it). Set all environment variables in Hostinger's Node.js application environment, point the domain to the app, enable HTTPS, and configure the cron job above. Do not upload `.env` to a public web root.

If your Hostinger plan supports only static PHP/shared hosting and does not support a persistent Node.js app, this current TanStack server runtime cannot be deployed there as-is. In that case, move the server functions, WhatsApp webhook and cron worker to Supabase Edge Functions before using static hosting.

## Validation checklist

Before production use, test with a dedicated Meta test number and Supabase test business:

- Sign-up, email confirmation and sign-in.
- First-shop creation.
- Add customer and verify customer balances.
- Create bill with advance payment.
- Record partial and full payments; confirm balance becomes zero after settlement.
- Connect a separate WhatsApp account for each test business.
- Submit and approve the Utility template.
- Send a manual reminder and confirm delivery callback.
- Run the cron endpoint and verify one-day-before, due-date and overdue reminders.
- Confirm no duplicate reminders and no cross-business data access.

No real Meta or Supabase credentials are included in this repository. A production test cannot pass until the owner supplies valid credentials and applies the SQL migration.
