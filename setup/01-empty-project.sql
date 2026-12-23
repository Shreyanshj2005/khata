-- Only for a new Supabase database. Run 02 afterwards.
begin;
create table public.businesses(id uuid primary key default gen_random_uuid(), name text not null check(trim(name)<>''), currency_code text default 'INR', created_by uuid not null references auth.users, created_at timestamptz default now());
create table public.business_members(business_id uuid references public.businesses, user_id uuid references auth.users, member_role text not null default 'owner', primary key(business_id,user_id));
create index on public.business_members(user_id);
create function public.is_business_member(target_business_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.business_members where user_id=auth.uid() and business_id=target_business_id)
$$;
create function public.create_business(business_name text) returns uuid language plpgsql security definer set search_path='' as $$
declare bid uuid;
begin
 insert into public.businesses(name,created_by) values(trim(business_name),auth.uid()) returning id into bid;
 insert into public.business_members(business_id,user_id) values(bid,auth.uid());
 return bid;
end $$;
create table public.customers(id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, name text not null check(trim(name)<>''), mobile text not null, whatsapp_number text, opening_balance numeric(14,2) not null default 0 check(opening_balance>=0), notes text, address text, created_at timestamptz default now(), unique(business_id,id));
create table public.bills(id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, customer_id uuid not null, bill_number text not null check(trim(bill_number)<>''), bill_date date not null, due_date date not null, description text not null, total_amount numeric(14,2) not null check(total_amount>0), request_key text not null, notes text, created_at timestamptz default now(), updated_at timestamptz default now(), foreign key(business_id,customer_id) references public.customers(business_id,id), unique(business_id,request_key), unique(business_id,customer_id,id));
create unique index on public.bills(business_id,lower(bill_number));
create index on public.bills(business_id,bill_date desc);
create index on public.bills(due_date);
create table public.payments(id uuid primary key default gen_random_uuid(), business_id uuid not null, customer_id uuid not null, bill_id uuid, amount numeric(14,2) not null check(amount>0), payment_method text not null check(payment_method in ('cash','upi','bank_transfer','other')), paid_at timestamptz not null, notes text, request_key text not null, created_by uuid not null default auth.uid(), created_at timestamptz default now(), reference text, correction_of uuid, foreign key(business_id,customer_id) references public.customers(business_id,id), foreign key(business_id,customer_id,bill_id) references public.bills(business_id,customer_id,id),unique(business_id,request_key));
create index on public.payments(bill_id);
create index on public.payments(business_id,customer_id,paid_at desc);
do $$ declare t text; begin
 foreach t in array array['businesses','business_members','customers','bills','payments'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from anon,authenticated',t);
 execute format('grant select on public.%I to authenticated,service_role',t);
 execute format('create policy member_read on public.%I for select to authenticated using(public.is_business_member(%I))',t,case when t='businesses' then 'id' else 'business_id' end);
 end loop;
end $$;
grant insert(business_id,name,mobile,whatsapp_number,opening_balance,notes) on public.customers to authenticated;
create policy add_customer on public.customers for insert to authenticated with check(public.is_business_member(business_id));
grant update(name,mobile,whatsapp_number,notes) on public.customers to authenticated;
create policy edit_customer on public.customers for update to authenticated
 using(public.is_business_member(business_id)) with check(public.is_business_member(business_id));
create view public.bill_balances with(security_invoker=true) as
 select b.id bill_id,b.business_id,b.customer_id,b.bill_number,b.bill_date,b.due_date,b.description,b.notes,b.created_at,b.total_amount,coalesce(p.paid,0) amount_received,b.total_amount-coalesce(p.paid,0) balance_due
 from public.bills b left join (select bill_id,sum(amount) paid from public.payments group by bill_id) p on p.bill_id=b.id;
create view public.customer_balances with(security_invoker=true) as
 select c.id customer_id,c.business_id,c.name,c.mobile,c.whatsapp_number,c.address,c.created_at,c.opening_balance,coalesce(b.total,0) total_billed,coalesce(p.total,0) total_paid,c.opening_balance+coalesce(b.total,0)-coalesce(p.total,0) balance_due
 from public.customers c left join (select customer_id,sum(total_amount) total from public.bills group by customer_id)b on b.customer_id=c.id
 left join (select customer_id,sum(amount) total from public.payments group by customer_id)p on p.customer_id=c.id;
create view public.business_dashboard_summary with(security_invoker=true) as
 select s.id business_id,c.customer_count,c.total_credit,c.total_received,c.total_pending,b.*
 from public.businesses s cross join lateral (
 select count(*) customer_count,coalesce(sum(opening_balance+total_billed),0) total_credit,coalesce(sum(total_paid),0) total_received,coalesce(sum(balance_due),0) total_pending from public.customer_balances where business_id=s.id)c
 cross join lateral (select count(*) bill_count,count(*) filter(where due_date=d and balance_due>0) due_today_count,
 coalesce(sum(balance_due) filter(where due_date=d),0) due_today_amount,count(*) filter(where due_date<d and balance_due>0) overdue_count,coalesce(sum(balance_due) filter(where due_date<d),0) overdue_amount
 from public.bill_balances cross join (select (now() at time zone 'Asia/Kolkata')::date d) dates where business_id=s.id)b;
grant select on public.bill_balances,public.customer_balances,public.business_dashboard_summary to authenticated,service_role;

create function public.record_payment(p_business_id uuid,p_customer_id uuid,p_bill_id uuid,p_amount numeric,p_payment_method text,p_paid_at timestamptz,p_notes text,p_request_key text) returns uuid language plpgsql security definer set search_path='' as $$
declare remaining numeric:=p_amount; part numeric; r record; first_id uuid; pid uuid; k text:=p_request_key;
begin
 if not public.is_business_member(p_business_id) then raise exception 'Shop access denied'; end if;
 perform 1 from public.customers where id=p_customer_id and business_id=p_business_id for update;
 if not found or p_amount is null or p_amount<=0 or round(p_amount,2)<>p_amount or p_amount::text='NaN' then raise exception 'Invalid customer or payment'; end if;
 select id into first_id from public.payments where business_id=p_business_id and request_key=k;
 if found then return first_id; end if;
 -- Overall receipts pay oldest unpaid bills first, then opening debt.
 for r in select * from public.bill_balances where customer_id=p_customer_id and balance_due>0 and (p_bill_id is null or bill_id=p_bill_id) order by due_date,bill_date,bill_id loop
 part:=least(r.balance_due,remaining);
 insert into public.payments(business_id,customer_id,bill_id,amount,payment_method,paid_at,notes,request_key) values(p_business_id,p_customer_id,r.bill_id,part,p_payment_method,p_paid_at,p_notes,k) returning id into pid;
 first_id:=coalesce(first_id,pid); remaining:=remaining-part; k:=p_request_key||':'||pid;
 if remaining=0 then return first_id; end if;
 end loop;
 if p_bill_id is not null or remaining>(select balance_due from public.customer_balances where customer_id=p_customer_id) then raise exception 'Payment exceeds outstanding balance or bill is invalid'; end if;
 insert into public.payments(business_id,customer_id,amount,payment_method,paid_at,notes,request_key) values(p_business_id,p_customer_id,remaining,p_payment_method,p_paid_at,p_notes,k) returning id into pid;
 return coalesce(first_id,pid);
end $$;
create function public.create_bill_entry(p_business_id uuid,p_customer_id uuid,p_bill_number text,p_bill_date date,p_description text,p_total_amount numeric,p_amount_received numeric,p_payment_method text,p_due_date date,p_notes text,p_request_key text) returns uuid language plpgsql security definer set search_path='' as $$
declare bid uuid;
begin
 if not public.is_business_member(p_business_id) then raise exception 'Shop access denied'; end if;
 perform 1 from public.customers where id=p_customer_id and business_id=p_business_id for update;
 if not found or p_amount_received is null or p_amount_received<0 or p_amount_received>p_total_amount or p_total_amount::text='NaN' or round(p_total_amount,2)<>p_total_amount then raise exception 'Invalid customer or bill amount'; end if;
 select id into bid from public.bills where business_id=p_business_id and request_key=p_request_key;
 if found then return bid; end if;
 insert into public.bills(business_id,customer_id,bill_number,bill_date,description,total_amount,due_date,notes,request_key) values(p_business_id,p_customer_id,trim(p_bill_number),p_bill_date,p_description,p_total_amount,coalesce(p_due_date,p_bill_date),p_notes,p_request_key) returning id into bid;
 if p_amount_received>0 then perform public.record_payment(p_business_id,p_customer_id,bid,p_amount_received,p_payment_method,(p_bill_date+time '12:00') at time zone 'Asia/Kolkata',p_notes,'initial:'||bid); end if;
 return bid;
end $$;
revoke execute on function public.create_business,public.record_payment,public.create_bill_entry,public.is_business_member from public,anon;
grant execute on function public.create_business,public.record_payment,public.create_bill_entry,public.is_business_member to authenticated;
commit;
