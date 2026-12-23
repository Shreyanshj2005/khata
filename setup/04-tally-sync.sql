-- Additive. Run once on the Khata database after core billing setup.
begin;
create table public.khata_tally_status(
 business_id uuid primary key references public.businesses(id),
 company text not null check(length(trim(company))>0),
 checked_at timestamptz not null default now(),
 state text not null check(state in ('online','offline','review','preview')),
 detail text not null default ''
);
create table public.khata_tally_journal(
 business_id uuid not null references public.khata_tally_status(business_id),
 doc_key text not null,
 signature text not null,
 state text not null check(state in ('sending','done','review')),
 detail text not null default '',
 updated_at timestamptz not null default now(),
 primary key(business_id,doc_key)
);
alter table public.khata_tally_status enable row level security;
alter table public.khata_tally_journal enable row level security;
revoke all on public.khata_tally_status,public.khata_tally_journal from public,anon,authenticated;
grant select,insert on public.khata_tally_status,public.khata_tally_journal to authenticated;
grant update(checked_at,state,detail) on public.khata_tally_status to authenticated;
grant update(updated_at,state,detail) on public.khata_tally_journal to authenticated;
create policy tally_status_staff on public.khata_tally_status for select to authenticated using(public.is_business_member(business_id));
create policy tally_status_admin on public.khata_tally_status for all to authenticated using(
 exists(select from public.business_members m where m.business_id=khata_tally_status.business_id and m.user_id=auth.uid() and lower(m.member_role::text) in ('owner','admin')));
create policy tally_journal_admin on public.khata_tally_journal for all to authenticated using(
 exists(select from public.business_members m where m.business_id=khata_tally_journal.business_id and m.user_id=auth.uid() and lower(m.member_role::text) in ('owner','admin')));
notify pgrst, 'reload schema';
commit;
