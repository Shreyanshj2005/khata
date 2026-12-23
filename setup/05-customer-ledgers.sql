-- Apply after setup 04. Additive, no backfill or ledger postings during installation.
begin;
create table public.khata_tally_customers(
 business_id uuid not null references public.khata_tally_status(business_id),
 guid text not null,
 customer_id uuid not null references public.customers(id),
 ledger_name text not null,
 source_mobile text not null default '',
 address text not null default '',
 gstin text not null default '',
 credit_days integer check(credit_days between 0 and 365),
 managed boolean not null,
 approved_number text,
 primary key(business_id,guid),
 unique(business_id,customer_id)
);
alter table public.khata_tally_customers enable row level security;
revoke all on public.khata_tally_customers from public,anon,authenticated;
grant select on public.khata_tally_customers to authenticated;
create policy read_tally_customer on public.khata_tally_customers for select to authenticated using(public.is_business_member(business_id));
create index if not exists khata_customer_lookup on public.customers(business_id,lower(btrim(name)));

create index if not exists khata_customer_mobile_lookup on public.customers(business_id,(right(regexp_replace(mobile,'[^0-9]','','g'),10)));
create function public.import_tally_customers(p_business_id uuid,p_company text,p_rows jsonb,p_preview boolean default true)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb; link public.khata_tally_customers%rowtype; c public.customers%rowtype;
 g text; n text; m text; a text; gst text; days integer; owned boolean; action text; result jsonb:='[]'; existing integer;
begin
 if not exists(select from public.business_members where business_id=p_business_id and user_id=auth.uid() and lower(member_role::text) in ('admin','owner')) then raise exception 'Shop admin required'; end if;
 if jsonb_array_length(p_rows)>100 or p_preview is null then raise exception 'Invalid batch'; end if;
 if not p_preview then
 perform 1 from public.khata_tally_status where business_id=p_business_id and company=p_company for update;
 if not found then raise exception 'Check linked Tally company'; end if;
 end if;
 for r in select value from jsonb_array_elements(p_rows) loop
 begin
 g:=trim(r->>'guid');n:=trim(r->>'name');m:=coalesce(r->>'mobile','');a:=coalesce(r->>'address','');gst:=coalesce(r->>'gstin','');days:=(r->>'days')::integer;
 if coalesce(length(g),0) not between 1 and 180 or coalesce(length(n),0) not between 1 and 300
 or (m<>'' and m!~'^[6-9][0-9]{9}$') or length(a)>2000 or length(gst)>30 or days not between 0 and 365 then raise exception 'Invalid ledger details'; end if;
 select * into link from public.khata_tally_customers where business_id=p_business_id and guid=g;
 select count(*) into existing from public.customers where business_id=p_business_id and lower(btrim(name))=lower(n);
 if existing>1 then raise exception 'Duplicate customer names'; end if;
 select * into c from public.customers where business_id=p_business_id and lower(btrim(name))=lower(n);
 if link.customer_id is not null and c.id is distinct from link.customer_id then raise exception 'Ledger renamed or linked customer changed'; end if;
 if link.customer_id is null and exists(select from public.khata_tally_customers where business_id=p_business_id and customer_id=c.id) then raise exception 'Different ledger already linked'; end if;
 if m<>'' and exists(select from public.customers where business_id=p_business_id and id is distinct from c.id and right(regexp_replace(mobile,'[^0-9]','','g'),10)=m) then raise exception 'Mobile belongs to another customer'; end if;
 if link.customer_id is null and c.id is not null and m<>'' and coalesce(c.mobile,'')<>'' and right(regexp_replace(c.mobile,'[^0-9]','','g'),10)<>m then raise exception 'Existing mobile differs'; end if;
 action:=case when c.id is null then 'create' when link.customer_id is null then 'link' else 'refresh' end;
 owned:=coalesce(link.managed,c.id is null or (coalesce(c.mobile,'')='' and coalesce(c.whatsapp_number,'')=''));
 if not p_preview then
 if c.id is null then
 insert into public.customers(business_id,name,mobile,address,opening_balance,notes) values(p_business_id,n,m,nullif(a,''),0,'Tally ledger') returning * into c;
 else
 if owned and link.customer_id is not null and link.source_mobile<>m then
 update public.khata_tally_customers set approved_number=null where business_id=p_business_id and customer_id=c.id;
 update public.whatsapp_messages set status='cancelled',last_error='Tally contact changed',updated_at=now()
 where business_id=p_business_id and customer_id=c.id and status in ('pending','failed') and provider_message_id is null;
 update public.customers set whatsapp_number=null,
 mobile=case when coalesce(mobile,'')=link.source_mobile then m else mobile end
 where business_id=p_business_id and id=c.id;
 end if;
 update public.customers set address=case when coalesce(address,'')='' then nullif(a,'') else address end,
 mobile=case when owned and coalesce(mobile,'')='' then m else mobile end
 where id=c.id and business_id=p_business_id;
 end if;
 insert into public.khata_tally_customers(business_id,guid,customer_id,ledger_name,source_mobile,address,gstin,credit_days,managed)
 values(p_business_id,g,c.id,n,m,a,gst,days,owned)
 on conflict (business_id,guid) do update set ledger_name=excluded.ledger_name,source_mobile=excluded.source_mobile,address=excluded.address,gstin=excluded.gstin,credit_days=excluded.credit_days;
 end if;
 result:=result||jsonb_build_array(jsonb_build_object('guid',g,'id',c.id,'action',action));
 exception when others then
 result:=result||jsonb_build_array(jsonb_build_object('guid',g,'error',case when sqlstate='P0001' then sqlerrm else 'Check customer schema or constraints ('||sqlstate||')' end));
 end;
 end loop;
 return result;
end $$;
create function public.confirm_tally_contact(p_business_id uuid,p_customer_id uuid,p_mobile text,p_consent boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select from public.business_members where business_id=p_business_id and user_id=auth.uid() and lower(member_role::text) in ('admin','owner')) then raise exception 'Shop admin required'; end if;
 if p_mobile is null or p_consent is null or (p_mobile<>'' and p_mobile!~'^[6-9][0-9]{9}$') or (p_consent and p_mobile='') then raise exception 'Enter a valid Indian mobile'; end if;
 update public.khata_tally_customers set approved_number=case when p_consent then '91'||p_mobile end where business_id=p_business_id and customer_id=p_customer_id and managed;
 if not found then raise exception 'Contact is not managed by this import'; end if;
 update public.customers set mobile=p_mobile,whatsapp_number=case when p_consent then p_mobile end where business_id=p_business_id and id=p_customer_id;
 update public.whatsapp_messages set status='cancelled',last_error='Contact permission changed',updated_at=now()
 where business_id=p_business_id and customer_id=p_customer_id and status in ('pending','failed') and provider_message_id is null and (not p_consent or recipient<>'91'||p_mobile);
end $$;
-- Do not enqueue automatic or manual messages to a newly imported, unconfirmed recipient.
create function public.guard_tally_recipient() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from public.khata_tally_customers where business_id=new.business_id and customer_id=new.customer_id and managed and (approved_number is null or approved_number is distinct from new.recipient)) then
 if new.kind='manual' then raise exception 'Confirm customer consent and mobile in the Tally contact section first'; end if;
 return null;
 end if;
 return new;
end $$;
create trigger check_tally_recipient before insert on public.whatsapp_messages for each row execute function public.guard_tally_recipient();
revoke all on function public.import_tally_customers,public.confirm_tally_contact,public.guard_tally_recipient from public,anon,authenticated;
grant execute on function public.import_tally_customers,public.confirm_tally_contact to authenticated;
notify pgrst,'reload schema';
commit;
