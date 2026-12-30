# Digital Udhaar Khata • Node + Supabase

**For automatic TallyPrime synchronization, follow [DESKTOP-SETUP.md](DESKTOP-SETUP.md).** For a working desktop sync installation, apply only setup/05-customer-ledgers.sql. For an existing Khata without desktop sync, install 04 then 05. New debtor ledgers are imported automatically before bills. Confirm WhatsApp opt-in from the customer page. Section 4 below covers manual exchange only. Never use both workflows on the same vouchers.

Use Node 24 and npm. Start in the extracted directory containing package.json. This is an application server with API routes. A static file upload cannot run it.

## 1. Prepare Supabase

Use one Supabase project for both browser and server. Take a backup before any changes. Use SQL Editor, one whole file at a time.

- **Existing Khata** — run only the read-only setup/00-check-existing.sql first. Compare the output with the application queries. If all core objects exist, skip 01. If all WhatsApp objects already exist, skip 02. If none of the WhatsApp objects exist and core billing is present, run 02. If partially installed, reconcile missing definitions on a staging copy before deploying. If only whatsapp_accounts is absent, use drizzle/migrations/0002_per_business_whatsapp_accounts.sql. Do not replay the old Drizzle scripts after 02.
- **Empty project** — run setup/01-empty-project.sql, then setup/02-whatsapp-only-if-missing.sql.
- **Both paths** — when using this server version, apply setup/03-server-settings.sql with the matching WhatsApp schema. It routes settings changes through server checks. Run 00 again and look for MISSING. This inventory cannot verify function behavior, policies or data. Test on staging with the checklist below.
- Apply [setup/07-customer-archive.sql](setup/07-customer-archive.sql) once. It replaces the old delete function and works without step 06. Owners and admins can archive a settled customer from their profile and restore them under Customers → Archived. Reports include archived customers. A new bill, including one imported from Tally, returns a customer to Active.
- Enable email confirmation. Set the Supabase Auth Site URL to your actual HTTPS site and allow its redirect URL including the trailing slash. For the previously selected Hostinger site use https://chosen-white-tiger-47.hostingersite.com/ if still current. Add the local URL printed by Vite for development. Google login is optional via VITE_ENABLE_GOOGLE=true and a configured Supabase Google provider.

## 2. Configure the application

~~~powershell
npm ci
npm run configure
notepad .env.local
~~~

Skip configure if .env.local exists. It creates independent random secrets and refuses to overwrite a file. Set VITE_SUPABASE_URL and SUPABASE_URL to the same project URL. Set both publishable key entries to the same public key. Put the service role or server secret only in SUPABASE_SERVICE_ROLE_KEY. Keep the encryption key stable across redeployments and keep a private backup. Replace the Meta app secret before connecting WhatsApp. Never publish .env.local.

~~~powershell
npm run dev
~~~

Use the printed local URL. Sign up, confirm email, create the shop and add a customer. Open the customer to add a bill. Check Bills → All after refreshing. A new schema posts the initial receipt with the bill in one transaction. Overall payments allocate to the earliest due bills first and then opening debt, possibly creating multiple receipt rows. On an existing database test its allocation rules separately. A payment against a specific bill is preferable when matching Tally.

## 3. Hostinger and reminders

Use a continuously running Node app or VPS. Install with npm ci including dev dependencies for the build. Set all environment values in the host before building and at runtime. Rebuild after changing VITE_ values. Build with npm run build and start with npm start (entry scripts/start.mjs). Use the host port. On a VPS keep the process running behind HTTPS. Do not serve the project directory as a public folder.

### Connect an existing WhatsApp Business number

For the administrator, complete these steps once per Meta app.

- In [Meta for Developers](https://developers.facebook.com/apps/) select the business app, enable WhatsApp and create a Facebook Login for Business configuration for WhatsApp Embedded Signup. Use a current configuration with WhatsApp messaging and management access. Enable the JavaScript SDK for login, allow the production HTTPS domain and complete the necessary business verification and app review for client businesses. Confirm the business can use [WhatsApp Business app onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users).
- Set `META_APP_ID` and `META_WHATSAPP_CONFIG_ID` on the Node server. The configuration ID comes from Facebook Login for Business. Use the same app for the webhook and app secret. The server also needs the Supabase and encryption settings above. Keep all secrets out of VITE variables. Restart after changing server settings.
- Allow the Meta SDK from connect.facebook.net and Facebook pop-ups. If setup is incomplete, the page shows an administrator notice. The previous manual connection remains under Advanced setup. No additional database migration is needed for shops that already have the WhatsApp tables.
- In **Reminders → Connect WhatsApp**, the owner enters the shop number (10 digits for India, otherwise include + and country code), chooses text or a bill photo, signs in with Facebook, chooses the same number, confirms in WhatsApp Business and clicks **Finish**. Even if Meta returns only the account ID for Coexistence, Khata checks for an exact, unique number match. The server checks that the number belongs to the selected account, subscribes the app and stores the encrypted token. The connector accepts an existing connected Cloud API number or an eligible mobile number through Coexistence. It does not register a fresh API number, transfer chat history or remove the mobile account. If Meta does not offer Coexistence, stop and verify eligibility before making changes.
- After **Finish**, look for **WhatsApp connected** in Reminders or on the dashboard. If the popup only returns a login code, the server checks the token against this app and requires exactly one shared WhatsApp management account, the exact shop number and active Business app coexistence. Never record Graph URLs or tokens in proxy or application logs.
- If the page closed or the response was lost, use **Reminders → Check connection**. This checks the saved number for this shop without another Facebook login. If no number was saved, repeat **Connect WhatsApp** and finish the phone confirmation. Template problems have a separate **Check WhatsApp setup** action.
- Verify the displayed number and the template status. Connecting leaves automatic reminders off. Disconnecting removes local credentials. Revoke the business integration separately in Meta if access must end there too.

### Server and delivery checklist

1. Set META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN, META_GRAPH_API_VERSION (a version supported by your Meta app), WHATSAPP_TOKEN_ENCRYPTION_KEY and REMINDER_CRON_SECRET. Use distinct secrets. Each shop uses its own WhatsApp number and account token under the configured Meta app.
2. In Meta configure https://YOUR-DOMAIN/api/public/whatsapp/webhook with the verify token. Embedded Signup subscribes the app to the WhatsApp Business Account. For a manual connection, subscribe it yourself. Enable messages, message_template_status_update and account_update events. For Coexistence, check Meta’s additional webhook and onboarding requirements for existing Business app users before rollout. Khata does not import chat history. Keep outbound request URLs out of server logs because the server-side OAuth exchange includes credentials. Use a token with messaging and management permissions for the correct phone number ID and WhatsApp Business Account ID.
3. The guided connection checks the chosen en_US template and requests approval if missing. For manual setup or a changed format, use **Check WhatsApp setup**, then create the template if absent. Wait for APPROVED. For photo reminders upload each matching image in **Bills → Bill photo**. Missing images cancel that reminder. Try one manual reminder with a consenting test recipient. Check for Delivered. Accepted alone proves only provider acceptance.
4. On one Node instance set REMINDER_WORKER=true and restart with npm start. It calls the local job every minute, up to three messages per run. Check server logs. The worker requires a listener reachable on 127.0.0.1 at PORT or NITRO_PORT. Development mode does not schedule jobs. Alternatively leave the worker off and schedule an external POST to /api/public/jobs/send-reminders with Authorization Bearer plus the cron secret, Content-Type application/json and body {"kind":"reminders"}.
5. Turn on automatic reminders only after verifying recipient consent for the whole shop. There is no individual opt-out switch. The mobile number is used if WhatsApp is blank. Disable automation if consent is withdrawn. Check outstanding bills before enabling. Jobs use Indian dates, including overnight, with one stage each on the day before, due date and next day. Missed days are not replayed. Only customers receive these reminders. Check the dashboard for shop totals. Review unknown outcomes before retrying.

## 4. TallyPrime XML exchange

Open Bills → TallyPrime. Test with a backup company. Use this optional reviewed file transfer only for records outside the desktop sync range.

- **Tally to Khata** — export Sales vouchers as XML. Add a customer whose unique name matches the party ledger. Choose the file, select a voucher, check the gross party debit, set due date and initial receipt, and save. Repeat for each wanted sale. The default due date is the sale date. Record later receipts separately before enabling reminders. An existing bill number is skipped. No historical receipts, cancellations, changes, stock or tax lines are applied automatically.
- **Khata to Tally** — choose one bill, enter existing sales and bank ledger names, then download XML. Use TallyPrime transaction import in the intended company. Use matching customer ledgers with bill-wise tracking, Cash for cash receipts and the selected bank for UPI and transfers. Other payments require manual entry. Choose sale only or receipts only as needed. Receipts exports contain **all linked receipts**, including any previously exported. Never reimport an already posted voucher. No export history is tracked. Review the import report and party balance.
- Supports plain INR accounting entries with one party debit. Do not use the accounting export for GST or inventory invoices requiring item or tax splits. Compare company names, voucher numbering settings and ledger balances before importing. For a sample use a test customer named Demo Trader and setup/sample-sale.xml on staging only.

## 5. Verify

~~~powershell
npm run typecheck
npm run lint
npm test
npm run db-test
npm run build
npm run smoke
~~~

The database test uses isolated PGlite with simulated Supabase identities. The smoke test starts the production build on loopback port 39884 with fake credentials and mocked network calls. It never requires a live Meta or Supabase account. For live acceptance use a test customer, save ₹1,000 with ₹200 received, confirm ₹800 after reload, record ₹300 and confirm ₹500, then settle ₹500 and check reminders stop. Verify a delivery callback and compare a single voucher in a Tally test company before using real records.
