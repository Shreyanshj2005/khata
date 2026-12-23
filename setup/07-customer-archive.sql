-- Apply once to the Khata project. No existing customer or transaction is removed.
begin;

-- Retire the old destructive API, including for clients using cached JavaScript.
drop function if exists public.khata_delete_customer(uuid,uuid,text,text);
revoke delete on public.customers from public, anon, authenticated;

create table if not exists public.khata_customer_archives (
  customer_id uuid primary key references public.customers(id) on delete cascade,
  business_id uuid not null references public.businesses(id),
  archived_at timestamptz not null default now()
);
create index if not exists khata_archives_by_shop on public.khata_customer_archives(business_id,customer_id);
alter table public.khata_customer_archives enable row level security;
revoke all on public.khata_customer_archives from public,anon,authenticated;
grant select on public.khata_customer_archives to authenticated;
drop policy if exists khata_archive_read on public.khata_customer_archives;
create policy khata_archive_read on public.khata_customer_archives
  for select to authenticated using (public.is_business_member(business_id));

create or replace function public.khata_set_customer_archived(
  p_business_id uuid,p_customer_id uuid,p_archived boolean
) returns text language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.business_members where business_id=p_business_id
    and user_id=auth.uid() and lower(member_role::text) in ('owner','admin') for share;
  if not found then return 'forbidden'; end if;
  perform 1 from public.customers where business_id=p_business_id and id=p_customer_id for update;
  if not found or p_archived is null then return 'missing'; end if;

  if p_archived then
    if not exists (select from public.customer_balances where business_id=p_business_id
      and customer_id=p_customer_id and balance_due=0 and
      coalesce(opening_balance,0)+coalesce(total_billed,0)=coalesce(total_paid,0))
      then return 'unsettled'; end if;
    insert into public.khata_customer_archives(business_id,customer_id)
      values(p_business_id,p_customer_id) on conflict (customer_id) do nothing;
    return 'archived';
  end if;
  delete from public.khata_customer_archives where business_id=p_business_id and customer_id=p_customer_id;
  return 'active';
end;
$$;
revoke all on function public.khata_set_customer_archived(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.khata_set_customer_archived(uuid,uuid,boolean) to authenticated;

-- New activity, including an imported Tally sale, returns the customer to Active.
create or replace function public.khata_activate_on_bill() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from public.khata_customer_archives where customer_id=new.customer_id and business_id=new.business_id;
  return new;
end;
$$;
revoke all on function public.khata_activate_on_bill() from public,anon,authenticated;
drop trigger if exists khata_activate_on_bill on public.bills;
create trigger khata_activate_on_bill after insert on public.bills
  for each row execute function public.khata_activate_on_bill();
notify pgrst,'reload schema';
commit;
