# Khata Supabase setup status

## Project

The intended project reference is `jdkvkebsltrehpdpaazo`.
The public URL and publishable key are documented in `.env.example`.
Run `npm run configure` once to generate `.env.local` and fill in the remaining server settings. Keep private credentials out of source control.

## Existing database files

The repository contains these WhatsApp migrations under `drizzle/migrations`:

- `0000_add_whatsapp_reminder_automation.sql`
- `0001_restrict_whatsapp_internal_functions.sql`
- `0002_per_business_whatsapp_accounts.sql`

For a new empty database, follow the numbered SQL instructions in README.md and DESKTOP-SETUP.md. For an existing project, run the read-only inventory in setup/00-check-existing.sql first. Do not replay the initial schema or duplicate the WhatsApp migrations. Check that members can edit their own shop's customer details.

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
