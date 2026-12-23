-- Read-only inventory. Check argument names against src/lib/queries.ts before connecting an existing project.
with objects(name) as (values ('businesses'),('business_members'),('customers'),('bills'),('payments'),('customer_balances'),('bill_balances'),('business_dashboard_summary'),('whatsapp_accounts'),('whatsapp_messages'),('whatsapp_settings'),('whatsapp_webhook_events'),('whatsapp_inbound_messages')),
routines(name) as (values ('create_business'),('is_business_member'),('create_bill_entry'),('record_payment'),('queue_due_whatsapp_reminders'),('claim_whatsapp_messages'),('apply_whatsapp_status'),('normalize_whatsapp_number'))
select name,coalesce((select string_agg(column_name,', ' order by ordinal_position) from information_schema.columns where table_schema='public' and table_name=objects.name),'MISSING') as columns_or_arguments from objects
union all
select name,coalesce((select string_agg('('||pg_get_function_arguments(p.oid)||')',' OR ') from pg_proc p where p.pronamespace='public'::regnamespace and p.proname=routines.name),'MISSING') from routines order by 1;
