# Automatic TallyPrime sync on Windows

The website can stay on Hostinger. The connector runs on the Windows computer with TallyPrime. It uses the shop owner's or admin's normal Supabase session and calls Tally over 127.0.0.1. The browser can be closed. Keep Windows signed in, the PC awake, TallyPrime open with the correct company loaded, and internet access available. No inbound internet port is needed.

## Upgrade from the previous desktop connector

1. Stop the existing Windows task with `Stop-ScheduledTask -TaskName KhataTallySync`. Back up Supabase and the Tally company. Keep the existing desktop/settings.json and desktop/public.env private and preserve the server environment.
2. If setup 04 is already installed, run **only setup/05-customer-ledgers.sql** in the same Supabase SQL Editor. It requires the Khata customers, business membership, Tally status and WhatsApp message tables. Do not rerun the original schema scripts.
3. Deploy the updated website. Replace the application files on the Tally PC in the original directory and keep the two local configuration files. Run `npm ci` with Node 24. Confirm `"pull": true` in desktop/settings.json. Customer import defaults to enabled for pull mode, even with older settings. Set `"importCustomers": false` to retain the old name-only matching workflow.
4. Open the correct Tally company, run `npm run tally-preview` and check the list. The preview reads Supabase and Tally without posting changes. If login has expired, run `npm run tally-setup` again. Check the log before restarting using `Start-ScheduledTask -TaskName KhataTallySync`. If you moved the installation or never installed the task, run `npm run tally-install` instead.

## Automatic customer import

The connector reads Sundry Debtors and its subgroups before posting vouchers. It checks all debtor masters regardless of the voucher start date. Each Tally ledger is linked to one Khata customer by company and GUID. New customers are created even without a mobile number. A unique existing Khata name is matched after trimming spaces and ignoring case, with conflicting phone numbers held for review. A different ledger ID, a shared number, duplicate names or a renamed ledger can block a match. Review the desktop log, correct the source data and run preview again. No customer is deleted automatically.

- The customer detail page shows Tally address, GSTIN, credit period and Indian mobile where available. The credit period must be 0–365 whole days. New imported bills use that value or the configured creditDays fallback. This does not recalculate old due dates.
- New customer opening balances start at zero to avoid counting imported invoices twice. Prior balances and bills outside the selected voucher period need separate reconciliation.
- **WhatsApp** — open Customers, select a newly imported customer, verify or enter the mobile, confirm actual customer consent and choose Save contact. New contacts can receive reminders only after this step and normal WhatsApp setup. If the source mobile changes on a managed contact, reminders pause pending fresh consent. A manually corrected different number is retained. Existing Khata contacts with phone numbers keep their previous reminder settings. Review them before turning on automation.
- Test with one new credit customer, one without a mobile, and one existing customer. Allow two completed polls. Check that each customer occurs once, the first bill is linked correctly, and an unconfirmed contact has no outgoing reminder. Bills → TallyPrime displays the linked count and review status.

## First installation

1. Back up the company and Supabase data. Start with a test company and a separate test Khata project. Pause WhatsApp automation while importing or reconciling historical records. A sale and its payment are separate operations, so a balance may be temporarily incomplete.
2. Finish the existing Khata configuration in README.md. For an existing working project run **setup/04-tally-sync.sql** followed by **setup/05-customer-ledgers.sql** once in the same Supabase SQL Editor. These add status, journal and customer mapping tables. It requires the existing membership table, member function, and bill and payment functions. Check both tables have request_key and the functions use that key to deduplicate retries. The supplied 01 setup provides this on a blank database.
3. Deploy the updated web app with the same environment. Go to Bills → TallyPrime → Desktop sync and copy the Shop ID. This is the business UUID, separate from the Supabase project reference.
4. In TallyPrime enable the local HTTP/XML server (typically port 9000) in connectivity settings. Keep the port private. Load just the intended company. Use existing customer ledgers under Sundry Debtors with bill-wise tracking and unique names. Configure Sales, Cash and the bank ledger. Use a voucher numbering arrangement that preserves imported numbers. Do not strip the [KH:…] narration marker.
5. On that PC install Node 24 and extract the project into a permanent user-owned folder. Keep the entire folder. Do not copy server .env files or Meta secrets to this computer. From that folder in PowerShell run

~~~powershell
npm ci
npm run tally-setup
~~~

6. Save and close the two Notepad windows. In desktop/public.env enter only the Supabase project URL and publishable key. In desktop/settings.json set business, exact company name, port, first eligible date (YYYY-MM-DD), creditDays and exact ledger names. Start with today's date for a new rollout. The date is inclusive and uses voucher dates, so selecting a historical date can send or import existing bills. Keep this start date stable. Set push to true for Khata → Tally and pull to true for Tally → Khata. For only one direction set the other to false. Enter a confirmed owner/admin email and password at the Windows prompt. The password is passed to the local login process via standard input. The session is encrypted for your Windows user.
7. Review the preview. It reads both systems without writing accounting records. Fix mismatches before enabling sync. If local PowerShell policy blocks the scripts, use your organization's approved signing process. To run another preview before installing, use npm run tally-preview.
8. Run the following command, check the preview again and type LIVE only when ready to allow accounting entries.

~~~powershell
npm run tally-install
~~~

The Windows task KhataTallySync starts now and at subsequent logons. One connector per shop and one scheduled task per PC are supported. It polls again 60 seconds after each pass and processes up to 25 successful new voucher entries per pass, plus customer batches of up to 100 each. The first live connection binds the shop to its configured company. A preview does not register the PC. If the database is inaccessible, the last heartbeat ages out after three minutes.

## Customer balances from Tally

Deploy the web and desktop changes together. Existing setups 04 and 05 are sufficient. With customer import enabled, Khata Connect v1.5.1 reads ClosingBalance from each matched Sundry Debtor as of the current Indian date. This is the net balance including earlier history, independent of the voucher start date. A debit appears as Tally due, a credit appears as Tally advance and unreadable values are marked unavailable. Only INR is supported.

In preview, search for a customer and compare the amount with their Tally ledger. After resuming, an owner or admin can see the latest reading in Customers and the customer profile. The dashboard shows linked dues and advances separately. The connector and open pages each check every minute. The latest successful reading can still be displayed when a PC is offline. Check the timestamp.

The existing shop-scoped journal stores one replaceable JSON result under `snapshot:customer-dues:v1`. It uses customer IDs and signed integer paise. It contains no new billing or payment entries. Existing journal policies limit access to the owner and admins. The snapshot does not affect opening balances, Khata transaction reports, bill-level collection or WhatsApp reminder amounts. Reconcile differences before sending reminders. A bill held for review can prevent matching a receipt while the customer's Tally closing balance remains visible.

If Tally sends no debtors, no reliable links or no usable balances or receipts, the connector keeps the previous web snapshot and reports the incomplete check. Real zero balances still replace previous dues. Check the last successful timestamp before using the amounts. Failed connections are retried on the next available minute tick while running. A stalled cloud request is bounded to 45 seconds. An ambiguous posting may still require review. Never manually repeat an uncertain payment.

## Tally paid and receipt history

The read-only receipt report starts at BooksFrom (or StartingFrom) and runs through the current Indian date. If neither is available, the connector flags the shorter, selected period. This does not extend the period for posting bills or payments. The selected company must contain the historical data. Records in separate companies or earlier files are not included.

For each linked debtor, **Tally paid** sums verified receipt credits against cash or bank debits, including unallocated and multi-bill receipts. One voucher can credit multiple linked customers. Each gets only their share. Tally due comes directly from ClosingBalance. Advances appear separately. The paid amount is a gross receipt total for the displayed dates. Refunds, journals, opening balances, credit notes and outgoing Payment vouchers do not count as customer receipts. Complex adjustments, identity conflicts and unverified bank accounts stay out of the verified total. Check partial data against the Receipt Register.

Owners and admins can expand **Tally receipts** on the profile to see dates, voucher numbers and amounts. The statement replaces its previous reading on each sync. It creates no payment or bill allocations. The separate voucher importer still posts only eligible transactions in the selected window. A posted receipt can appear in both views. Never add their totals together.

## Look up a missing receipt

Use [Khata Connect for Windows](desktop/windows/BUILD.md) or the scheduled worker, one per shop. In v1.5.1 use **Preview sync** or **Check payments while paused**. Search **Payment check** by receipt number, reference or date. Include other voucher types to locate a Payment, Journal or custom voucher without posting it as customer money. The worker log shows receipts separately from sales.

Open the newly extracted Windows application as the same Windows user. When a supported older connector is running, approve the update to pause that instance and switch to the new version. It checks the local instance and Windows process identity before closing it. A saved connection from the older release opens paused. Inspect the grouped reasons under **Sync diagnosis**. For import-only connections, edit the start date or cash and bank names while paused and preview again before resuming. Reconnecting is required to change two-way settings.

The selected period needs to include the receipt and any missing original sale. Confirm the shop, active company, mapped debtor, bill allocation and exact cash or bank ledger. A completed check can have zero new records even when there are receipts already in Khata. A preview does not post payments. Check the individual receipt after syncing. With v1.5.1, **History ready** means the customer payment was verified in preview. **History saved** means the snapshot was published. These counts include eligible bill-linked receipts. **History only** covers verified receipts without a reference, On Account, advances and split credits. They do not adjust bills. Conflicting GUIDs and ambiguous bill links still need review.

A single-entry cash receipt can put Cash in Account and the customer in Particulars. Both ledger views are supported. When the first response has only the header, the second must match the voucher identity. Verified credits can enter the customer statement without a bill ID. The customer's current due still comes from their ledger.

Open Dashboard → **Verified Tally payments** and search by customer, receipt number, amount or date. Each successful check rebuilds history from the source. One normalized voucher GUID can contribute once per credited customer. A corrected receipt replaces its earlier amount and a cancelled receipt drops out of this view. Existing posted transactions remain protected for separate reconciliation. No migration or journal reset is needed. Never enter the same receipt again to clear a warning.

## What transfers

| Direction | Supported entries |
| --- | --- |
| Khata → Tally | New INR sales as accounting vouchers plus linked receipts. Cash goes to the configured cash ledger. UPI and bank transfers go to the bank ledger. |
| Tally → Khata | Standard Sales vouchers with a GUID, unique voucher number, one party debit and one New Ref. Import-only mode can match a separate New Ref when the linked debtor and the sales voucher in the same period identify one verified bill. Two-way mode requires the bill number as reference. Standard Receipt vouchers with one Agst Ref, one party credit and one mapped cash or bank debit. |
| Review separately | Unknown ledgers, opening balances, Other payments, custom voucher types, credit notes, optional or cancelled vouchers, bill-level allocation of split receipts, foreign currencies, edits and deletions. |

The connector records the gross party amount. It does not create item lines, GST splits, inventories or new ledgers. Imported bills take the ledger credit period when supported, otherwise the configured creditDays. Bank receipts imported into Khata are classified as bank transfers. Do not enable outbound accounting-only sync for sales requiring tax or inventory detail. Do not enter the same receipt independently on both systems. Some same-day equal-amount receipts need review.

## Check a test company first

- Create a ₹1,000 Khata bill with ₹200 received. Confirm one sale and one receipt in Tally and ₹800 outstanding. Wait two cycles to check for duplicate entries.
- In Tally post a ₹300 cash receipt against that bill reference. Check Khata shows ₹500 outstanding after sync. Test a separate Tally-originated credit sale as well.
- Close Tally, then reopen it. Confirm the next successful poll restores the connection. Verify balances before enabling WhatsApp reminders. The WhatsApp scheduler is independent, so turn reminders off during an extended outage if payments are being recorded in Tally.
- Use Bills → TallyPrime for status and the last check. The Windows log is %LOCALAPPDATA%\KhataTally\sync.log. Protect it as business data. Check the journal in Supabase for rows in review or sending. A submission with an uncertain result stays on hold until a matching marker is found. Do not repeatedly reimport a rejected or timed-out voucher.

## Pause, resume and remove

~~~powershell
Stop-ScheduledTask -TaskName KhataTallySync
Start-ScheduledTask -TaskName KhataTallySync
~~~

Stop before changing credentials or running setup again. After a login expiry run npm run tally-setup again as the same Windows user and restart the task. For an unresolved journal entry, stop the task and reconcile the exact voucher, bill and receipt on both sides. If an administrator independently verifies that no posting occurred, they can remove only the corresponding failed journal row after backup and correction, then rerun preview and restart. Never clear the whole journal.

To uninstall, run these commands and remove the matching encrypted session file in %LOCALAPPDATA%\KhataTally. Revoke the session in Supabase if the PC changes ownership.

~~~powershell
Stop-ScheduledTask -TaskName KhataTallySync
Unregister-ScheduledTask -TaskName KhataTallySync
~~~

## Verification scope

Run npm run tally-test for simulated HTTP/XML, reconciliation, concurrency and duplicate checks. Run npm run db-test for isolated PostgreSQL checks. The Windows task, Windows session protection, customer-specific Supabase schema and live TallyPrime voucher settings require local verification.

[Tally XML integration reference](https://help.tallysolutions.com/xml-integration/)
