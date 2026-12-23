-- Install after the core Khata tables. Installation removes no customers.
begin;
create or replace function public.khata_delete_customer(
  p_business_id uuid, p_customer_id uuid, p_name text, p_mobile text
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  customer public.customers%rowtype;
begin
  -- Keep membership and customer stable through the final delete.
  perform 1 from public.business_members
   where business_id = p_business_id and user_id = auth.uid()
     and lower(member_role::text) in ('owner', 'admin')
   for share;
  if not found then return 'forbidden'; end if;

  select * into customer from public.customers
   where business_id = p_business_id and id = p_customer_id
   for update;
  if not found then return 'missing'; end if;
  if customer.name is distinct from p_name or coalesce(customer.mobile,'') is distinct from p_mobile
    then return 'changed'; end if;
  if coalesce(customer.opening_balance,0) <> 0 then return 'opening_balance'; end if;
  if exists(select from public.bills where customer_id = p_customer_id)
     or exists(select from public.payments where customer_id = p_customer_id)
    then return 'ledger'; end if;
  if to_regclass('public.khata_tally_customers') is not null then
    if exists(select from public.khata_tally_customers where customer_id = p_customer_id)
      then return 'tally'; end if;
  end if;
  if to_regclass('public.whatsapp_messages') is not null then
    if exists(select from public.whatsapp_messages where customer_id = p_customer_id)
      then return 'reminders'; end if;
  end if;

  delete from public.customers where id = p_customer_id and business_id = p_business_id;
  if not found then return 'missing'; end if;
  return 'deleted';
exception when foreign_key_violation then
  return 'linked';
end;
$$;
revoke all on function public.khata_delete_customer(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.khata_delete_customer(uuid,uuid,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
