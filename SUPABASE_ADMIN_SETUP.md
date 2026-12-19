# Khata Supabase setup status

## Project

The intended project reference is `jdkvkebsltrehpdpaazo`.
The public URL and publishable key are documented in `.env.example`.
Copy this file to `.env.local` for local development. Keep private credentials out of source control.

## Existing database files

The repository contains these WhatsApp migrations under `drizzle/migrations`:

- `0000_add_whatsapp_reminder_automation.sql`
- `0001_restrict_whatsapp_internal_functions.sql`
- `0002_per_business_whatsapp_accounts.sql`

The tracked migration directory does not contain an initial core ledger schema migration.
The application references businesses, business members, customers, bills, payments,
balance views and ledger functions. Obtain the original core schema from the project
administrator before attempting a fresh deployment. The WhatsApp files alone are
insufficient to establish a complete database.

## Deployment status

The repository configuration identifies the intended project. No database migration
has been applied or verified in this work. An administrator must reconcile the
existing database with the application and approve the deployment.

Authentication settings, business data isolation, webhook deployment and private
environment settings require separate administrator review. Confirm the deployment
URL and email provider settings in the project dashboard before onboarding users.

## Local checks

Run `npm install`, then `npm run dev`. Run `npm run lint`,
`npx tsc --noEmit`, `npm test` and `npm run build` for project checks.
Passing these checks does not establish live database connectivity or production readiness.
