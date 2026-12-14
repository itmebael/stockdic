-- Stock | Fresh Supabase installation | 2026-12-14
-- Run this entire file ONCE in the SQL Editor of an empty Supabase project.
-- Supabase supplies auth, storage, anon, authenticated and service_role.
-- No legacy migrations or sample balances are needed. Conflicts roll back the transaction.
begin;
set local search_path = public, pg_catalog;
grant usage on schema public to anon, authenticated, service_role;

create or replace function public.clerk_clinic() returns text language sql stable
set search_path = '' as $$
  select auth.jwt()->'app_metadata'->>'stock_clinic'
$$;
revoke all on function public.clerk_clinic() from public,anon;
grant execute on function public.clerk_clinic() to authenticated;
-- The legacy operator profile query reads only the signed-in user's verified account fields.
create view public.stock_branch_users with (security_invoker=true) as
select auth.uid() as user_id, auth.jwt()->'app_metadata'->>'stock_clinic' as clinic_id,
       auth.jwt()->'app_metadata'->>'stock_clerk' as full_name, 'stock_clerk'::text as role
where auth.uid() is not null and auth.jwt()->'app_metadata'->>'stock_clerk' is not null;
revoke all on public.stock_branch_users from public,anon,authenticated;
grant select on public.stock_branch_users to authenticated;

-- New clinics share one inventory table. Membership is assigned by register-clerk.
create table public.stock_clinics (
  id uuid primary key,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  name_key text generated always as (lower(regexp_replace(btrim(name), ' clinic$', '', 'i'))) stored unique,
  check (name_key <> '')
);
alter table public.stock_clinics enable row level security;
revoke all on public.stock_clinics from public, anon, authenticated;
grant select on public.stock_clinics to anon, authenticated, service_role;
create policy "List clinics for registration" on public.stock_clinics
  for select to anon, authenticated using (true);

-- Auth can supply app metadata during insertion or in a later update.
create or replace function public.register_stock_clinic() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.raw_app_meta_data ? 'new_clinic_name' then return new; end if;
  end if;
  insert into public.stock_clinics(id, name, color) values (
    (new.raw_app_meta_data->>'stock_clinic')::uuid,
    new.raw_app_meta_data->>'new_clinic_name',
    new.raw_app_meta_data->>'new_clinic_color'
  );
  return new;
end;
$$;
revoke all on function public.register_stock_clinic() from public, anon, authenticated;
drop trigger if exists create_stock_clinic on auth.users;
create trigger create_stock_clinic after insert or update of raw_app_meta_data on auth.users
  for each row when (new.raw_app_meta_data ? 'new_clinic_name')
  execute function public.register_stock_clinic();

create table public.stock_clinic_items (
  id bigint generated always as identity primary key,
  clinic_id uuid not null default ((auth.jwt()->'app_metadata'->>'stock_clinic')::uuid)
    references public.stock_clinics(id),
  item_id text not null check (btrim(item_id) <> ''),
  description text not null, category text not null, unit text not null,
  clinic_branch text not null, unit_price numeric not null default 0 check (unit_price >= 0),
  beginning_quantity numeric not null default 0, beginning_amount numeric not null default 0,
  incoming_quantity numeric not null default 0, incoming_amount numeric not null default 0,
  consumed_quantity numeric not null default 0, consumed_amount numeric not null default 0,
  expired_quantity numeric not null default 0, expired_amount numeric not null default 0,
  transfer_quantity numeric not null default 0, transfer_amount numeric not null default 0,
  ending_quantity numeric not null default 0 check (ending_quantity >= 0),
  ending_amount numeric not null default 0
);
create unique index stock_clinic_items_code on public.stock_clinic_items (clinic_id, lower(btrim(item_id)));
alter table public.stock_clinic_items enable row level security;
revoke all on public.stock_clinic_items from public, anon, authenticated;
grant select, insert on public.stock_clinic_items to authenticated;
grant update(description, category, unit, unit_price, ending_quantity, ending_amount)
  on public.stock_clinic_items to authenticated;
create policy "Stock clerk inventory" on public.stock_clinic_items
  for all to authenticated
  using (clinic_id::text = (select auth.jwt()->'app_metadata'->>'stock_clinic'));

alter table public.stock_clinics
  add column directory_id text generated always as (id::text) stored unique,
  add column dashboard_color text check(dashboard_color ~ '^#[0-9a-fA-F]{6}$'),
  add column receipt_aliases text[] not null default '{}';
grant update(dashboard_color) on public.stock_clinics to authenticated;
create policy change_clinic_color on public.stock_clinics for update to authenticated
  using (id::text=(select public.clerk_clinic()));

alter table public.stock_clinic_items
  add column stock_target numeric, add column reorder_level numeric,
  add constraint valid_levels check (
    (stock_target is null and reorder_level is null) or
    (stock_target is not null and reorder_level is not null and stock_target > reorder_level and reorder_level >= 0)
  );
grant update(stock_target,reorder_level) on public.stock_clinic_items to authenticated;
create view public.scanner_catalog with (security_barrier=true, security_invoker=true) as
  select id,clinic_id,description,unit,ending_quantity from public.stock_clinic_items;
revoke all on public.scanner_catalog from public,anon,authenticated;
grant select on public.scanner_catalog to authenticated;
-- 3. Departments and request history.
create table public.departments (
  id bigint generated always as identity primary key,
  clinic_id text not null references public.stock_clinics(directory_id),
  name text not null check (btrim(name) <> ''),
  unique(id,clinic_id)
);
create unique index departments_name on public.departments(clinic_id,lower(btrim(name)));
alter table public.departments enable row level security;
revoke all on public.departments from public,anon,authenticated;
grant select on public.departments to anon,authenticated;
grant insert(clinic_id,name) on public.departments to authenticated;
revoke select on public.departments from anon;
drop policy if exists department_list on public.departments;
create policy department_list on public.departments for select to authenticated
  using (clinic_id=(select public.clerk_clinic()));
create policy department_add on public.departments for insert to authenticated
  with check (clinic_id=(select public.clerk_clinic()));

create table public.department_requests (
  id bigint generated always as identity primary key,
  reference_number text not null unique, release_reference_number text,
  clinic_id text not null references public.stock_clinics(directory_id),
  department_id bigint not null, requester_name text, receiver_name text not null default '',
  remarks text, status text not null default 'pending' check (status in ('pending','approved','done','rejected')),
  request_date date not null default ((now() at time zone 'Asia/Manila')::date),
  created_at timestamptz not null default now(), approved_at timestamptz, completed_at timestamptz,
  release_bundle_scans jsonb,
  foreign key (department_id,clinic_id) references public.departments(id,clinic_id),
  unique(id,clinic_id)
);
create index department_requests_recent on public.department_requests(clinic_id,created_at desc);
create index department_requests_department on public.department_requests(department_id);
create table public.request_items (
  id bigint generated always as identity primary key,
  request_id bigint not null, clinic_id text not null,
  stock_item_id bigint check(stock_item_id is null),
  branch_stock_id bigint not null, unit text not null, requested_quantity numeric not null check(requested_quantity > 0),
  foreign key (request_id,clinic_id) references public.department_requests(id,clinic_id),
  unique(request_id,branch_stock_id)
);
create index request_items_clinic on public.request_items(clinic_id,id);
alter table public.department_requests enable row level security;
alter table public.request_items enable row level security;
revoke all on public.department_requests, public.request_items from public,anon,authenticated;
grant select on public.department_requests, public.request_items to authenticated;
grant insert(clinic_id,department_id,reference_number,requester_name,receiver_name,request_date,remarks,status)
  on public.department_requests to authenticated;
grant update(status,approved_at,completed_at,release_bundle_scans) on public.department_requests to authenticated;
grant insert on public.request_items to authenticated;
create policy request_read on public.department_requests for select to authenticated
  using(clinic_id=(select public.clerk_clinic()));
create policy request_create on public.department_requests for insert to authenticated
  with check(clinic_id=(select public.clerk_clinic()) and status='pending');
create policy request_update on public.department_requests for update to authenticated
  using(clinic_id=(select public.clerk_clinic()));
create policy item_read on public.request_items for select to authenticated
  using(clinic_id=(select public.clerk_clinic()));
create policy item_create on public.request_items for insert to authenticated
  with check(clinic_id=(select public.clerk_clinic()));

-- The release ledger prevents double deductions if a request is re-approved.
create table if not exists public.department_request_stock_releases (
  request_id bigint primary key references public.department_requests(id) on delete restrict,
  clinic_id text not null,
  released_at timestamptz not null default now()
);
alter table public.department_request_stock_releases enable row level security;
revoke all on table public.department_request_stock_releases from public, anon, authenticated;

-- 5. Delivery receipt capture, queue, and signed attachments.
create or replace function public.valid_vaccine_dr_items(items jsonb)
returns boolean language plpgsql immutable set search_path = public as $$
declare item jsonb;
begin
  if items is null or jsonb_typeof(items) <> 'array' then return false; end if;
  if jsonb_array_length(items) < 1 then return false; end if;
  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) <> 'object'
      or jsonb_typeof(item->'vaccine') is distinct from 'string'
      or length(trim(item->>'vaccine')) not between 1 and 200
      or jsonb_typeof(item->'quantity') is distinct from 'number' then
      return false;
    end if;
    if (item->>'quantity')::numeric < 1
      or (item->>'quantity')::numeric <> trunc((item->>'quantity')::numeric) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

create table if not exists public.vaccine_dr_requests (
  id bigint generated always as identity primary key,
  clinic_id text not null references public.stock_clinics(directory_id),
  dr_number text, acknowledged_at timestamptz,
  record_date date not null,
  items jsonb not null check (public.valid_vaccine_dr_items(items)),
  source text not null default 'head_office_request'
    check (source in ('old_dr', 'head_office_request')),
  dr_path text,
  created_at timestamptz not null default now(),
  check (source <> 'old_dr' or dr_path is not null),
  check (dr_path is null or dr_path like clinic_id || '/%')
);
create index if not exists vaccine_dr_requests_clinic_date_idx
  on public.vaccine_dr_requests (clinic_id, record_date desc);

alter table public.vaccine_dr_requests enable row level security;

create unique index vaccine_dr_number on public.vaccine_dr_requests(clinic_id,lower(btrim(dr_number)))
  where nullif(btrim(dr_number),'') is not null;
create index vaccine_dr_pending on public.vaccine_dr_requests(clinic_id,created_at,id)
  where acknowledged_at is null and dr_path is not null;
revoke all on public.vaccine_dr_requests from public,anon,authenticated;
grant select(id,clinic_id,dr_number),insert(clinic_id,dr_number,record_date,items,source,dr_path,acknowledged_at)
  on public.vaccine_dr_requests to anon;
grant select,insert,update,delete on public.vaccine_dr_requests to authenticated;
create policy capture_duplicate_check on public.vaccine_dr_requests for select to anon using(true);
create policy capture_receipt on public.vaccine_dr_requests for insert to anon
  with check(source='old_dr' and dr_path is not null and acknowledged_at is null);
create policy clerk_receipts on public.vaccine_dr_requests for all to authenticated
  using (clinic_id=(select public.clerk_clinic()));

-- Public queue shows receipt numbers only. The view owner reads the underlying pending rows.
create view public.pending_dr_queue with (security_barrier=true) as
  select id,clinic_id,dr_number,created_at from public.vaccine_dr_requests
  where acknowledged_at is null and dr_path is not null;
revoke all on public.pending_dr_queue from public,anon,authenticated;
grant select on public.pending_dr_queue to anon,authenticated;



-- Keep the first acknowledgment when another device submits the same receipt.
create or replace function public.preserve_dr_acknowledgment()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.acknowledged_at is not null then
    new.acknowledged_at := old.acknowledged_at;
  end if;
  return new;
end;
$$;

create trigger preserve_dr_acknowledgment
  before update on public.vaccine_dr_requests
  for each row execute function public.preserve_dr_acknowledgment();


-- 6. Monthly supply buffers and proof of approval.
create table if not exists public.inventory_buffer_requests (
  id bigint generated always as identity primary key,
  clinic_id text not null references public.stock_clinics(directory_id),
  request_month date not null check (extract(day from request_month) = 1),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0),
  status text not null default 'pending' check (status in ('pending','completed')),
  proof_path text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check (status <> 'completed' or (proof_path is not null and completed_at is not null))
);
create index if not exists inventory_buffer_clinic_month_idx on public.inventory_buffer_requests(clinic_id, request_month);
alter table public.inventory_buffer_requests enable row level security;

revoke all on public.inventory_buffer_requests from public,anon,authenticated;
grant select,insert(clinic_id,request_month,items) on public.inventory_buffer_requests to authenticated;
create policy buffer_history on public.inventory_buffer_requests for select to authenticated
 using(clinic_id=(select public.clerk_clinic()));
create policy buffer_submission on public.inventory_buffer_requests for insert to authenticated
 with check(clinic_id=(select public.clerk_clinic()) and status='pending');

-- 7. Both buckets are private. Uploads have a 10 MiB limit.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('clinic-dr','clinic-dr',false,10485760,array['image/jpeg','image/png','image/webp','application/pdf']),
 ('buffer-proof','buffer-proof',false,10485760,array['image/jpeg','image/png','image/webp']);
create policy stock_clerk_files_read on storage.objects for select to authenticated
  using(bucket_id in ('clinic-dr','buffer-proof') and (storage.foldername(name))[1]=(select public.clerk_clinic()));
create policy stock_clerk_files_write on storage.objects for insert to authenticated
  with check(bucket_id in ('clinic-dr','buffer-proof') and (storage.foldername(name))[1]=(select public.clerk_clinic()));
create policy stock_clerk_files_cleanup on storage.objects for delete to authenticated
  using((storage.foldername(name))[1]=(select public.clerk_clinic()) and (
    (bucket_id='clinic-dr' and not exists (select 1 from public.vaccine_dr_requests r where r.dr_path=storage.objects.name))
    or (bucket_id='buffer-proof' and not exists (select 1 from public.inventory_buffer_requests r where r.proof_path=storage.objects.name))
  ));
-- Store the clerk who recorded the request. Anonymous scans carry no signer.
alter table public.department_requests add column stock_clerk_name text
  default (auth.jwt()->'app_metadata'->>'stock_clerk');

create policy receipt_camera_upload on storage.objects for insert to anon
  with check(bucket_id='clinic-dr' and exists (
    select 1 from public.stock_clinics c where c.directory_id=(storage.foldername(storage.objects.name))[1]
  ));

create or replace function public.validate_clinic_request_item()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
declare available numeric;
begin
  perform 1 from public.department_requests
    where id=new.request_id and clinic_id=new.clinic_id and status='pending' for update;
  if not found then raise exception 'No matching pending request.'; end if;
  select ending_quantity into available from public.stock_clinic_items
    where clinic_id::text=new.clinic_id and id=new.branch_stock_id and unit=new.unit;
  if not found or available < new.requested_quantity then
    raise exception 'Stock is unavailable or does not match this clinic and unit.';
  end if;
  return new;
end $$;

create or replace view public.request_items_analytics with (security_invoker=true) as
select ri.id as request_item_id, dr.id as request_id, dr.reference_number, dr.release_reference_number,
       dr.clinic_id, c.name as clinic_name, d.name as department_name,
       dr.receiver_name, dr.requester_name, dr.request_date, dr.status, dr.remarks,
       dr.created_at as requested_at, dr.approved_at, dr.completed_at,
       ri.branch_stock_id as stock_item_id, i.item_id as item_code, i.description as item_name,
       i.category, ri.unit, ri.requested_quantity, i.ending_quantity as current_stock,
       i.unit_price, ri.requested_quantity*i.unit_price as requested_amount
from public.request_items ri
join public.department_requests dr on dr.id=ri.request_id
join public.stock_clinics c on c.directory_id=dr.clinic_id
join public.departments d on d.id=dr.department_id
join public.stock_clinic_items i on i.clinic_id=c.id and i.id=ri.branch_stock_id;
revoke all on public.request_items_analytics from public,anon,authenticated;
grant select on public.request_items_analytics to authenticated;

create or replace function public.release_department_request_stock(p_request_id bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  req public.department_requests%rowtype;
  line record;
  updated_id bigint;
  release_id bigint;
begin
  select * into req
  from public.department_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request % does not exist.', p_request_id;
  end if;
  if req.status not in ('approved', 'done') then
    raise exception 'Only approved requests can release stock.';
  end if;

  if not exists (
    select 1 from public.request_items
    where request_id = req.id and branch_stock_id is not null
  ) then
    return;
  end if;

  insert into public.department_request_stock_releases(request_id, clinic_id)
  values (req.id, req.clinic_id)
  on conflict (request_id) do nothing
  returning request_id into release_id;

  if release_id is null then
    return;
  end if;

  for line in
    select branch_stock_id, sum(requested_quantity)::numeric as quantity
    from public.request_items
    where request_id = req.id and branch_stock_id is not null
    group by branch_stock_id
    order by branch_stock_id
  loop
    if line.quantity is null or line.quantity <= 0 then
      raise exception 'Request contains an invalid quantity for stock item %.', line.branch_stock_id;
    end if;

    update public.stock_clinic_items
      set ending_quantity=ending_quantity-line.quantity,
          ending_amount=(ending_quantity-line.quantity)*unit_price,
          consumed_quantity=consumed_quantity+line.quantity,
          consumed_amount=consumed_amount+line.quantity*unit_price
      where id=line.branch_stock_id and clinic_id::text=req.clinic_id and ending_quantity>=line.quantity
      returning id into updated_id;

    if updated_id is null then
      raise exception 'Insufficient or missing stock for item % in clinic %.',
        line.branch_stock_id, req.clinic_id;
    end if;
  end loop;
end;
$function$;

revoke all on function public.release_department_request_stock(bigint) from public, anon, authenticated;


create or replace function public.release_department_request_stock_on_approval()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  if old.status is distinct from new.status and not (
    (old.status='pending' and new.status in ('approved','rejected')) or
    (old.status='approved' and new.status='done')
  ) then
    raise exception 'Invalid request status transition.';
  end if;

  if old.status = 'pending' and new.status = 'approved' then
    if jsonb_typeof(new.release_bundle_scans) is distinct from 'object' then
      raise exception 'Scan the stock bundle labels before releasing this request.';
    end if;

    if not exists (select 1 from public.request_items where request_id = new.id)
      or exists (
        select 1 from public.request_items
        where request_id = new.id and (
          branch_stock_id is null
          or requested_quantity is null
          or requested_quantity <= 0
        )
      ) then
      raise exception 'Every request line must have a clinic stock item and a positive quantity.';
    end if;

    if exists (
      select 1 from jsonb_each_text(new.release_bundle_scans) as scan(code, count)
      where split_part(code, ':', 2) <> new.clinic_id
        or code !~ '^stockdic:[0-9a-f-]{36}:[1-9][0-9]{0,18}:([1-9][0-9]{0,14}(\.[0-9]{0,14}[1-9])?|0\.[0-9]{0,14}[1-9])$'
        or count is null or count !~ '^[1-9][0-9]{0,14}$'
    ) then
      raise exception 'The release has an invalid label or a label from another clinic.';
    end if;

    if exists (
      with requested as (
        select branch_stock_id::text as item_id, sum(requested_quantity::numeric) as quantity
        from public.request_items
        where request_id = new.id
        group by branch_stock_id
      ), scanned as (
        select split_part(code, ':', 3) as item_id,
               sum(split_part(code, ':', 4)::numeric * count::numeric) as quantity
        from jsonb_each_text(new.release_bundle_scans) as scan(code, count)
        group by 1
      )
      select 1 from requested full join scanned using (item_id)
      where requested.quantity is distinct from scanned.quantity
    ) then
      raise exception 'Scanned quantities must match every requested item.';
    end if;

    perform public.release_department_request_stock(new.id);
  end if;
  return new;
end;
$function$;

revoke all on function public.release_department_request_stock_on_approval() from public,anon,authenticated;

-- Public QR workflow can submit a validated request without direct write or history privileges.
create or replace function public.create_scanned_request(
  p_clinic text,
  p_department bigint,
  p_requester text,
  p_reference text,
  p_scans jsonb
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  request_id bigint;
  previous public.department_requests%rowtype;
  line record;
  stock_unit text;
begin
  if p_clinic is null or p_clinic is distinct from public.clerk_clinic() then
    raise exception 'Sign in to the request clinic.' using errcode='42501';
  end if;
  if not exists (select 1 from public.stock_clinics where directory_id=p_clinic) or not exists (
    select 1 from public.departments where id = p_department and clinic_id = p_clinic
  ) then
    raise exception 'Choose a department from this clinic.';
  end if;
  if nullif(btrim(p_requester), '') is null or length(p_requester) > 120
    or p_reference is null or p_reference !~ '^REQ-[0-9]+-[A-F0-9]{24}$' then
    raise exception 'A requester name and valid request reference are required.';
  end if;
  if jsonb_typeof(p_scans) is distinct from 'object' or p_scans = '{}'::jsonb then
    raise exception 'Scan at least one item.';
  end if;
  if exists (
    select 1 from jsonb_each_text(p_scans) as scan(code, count)
    where split_part(code, ':', 2) <> p_clinic
      or code !~ '^stockdic:[0-9a-f-]{36}:[1-9][0-9]{0,18}:([1-9][0-9]{0,14}([.][0-9]{0,14}[1-9])?|0[.][0-9]{0,14}[1-9])$'
      or count is null or count !~ '^[1-9][0-9]{0,14}$'
  ) then
    raise exception 'One or more bundle labels are invalid for this clinic.';
  end if;

  insert into public.department_requests (
    clinic_id, department_id, requester_name, receiver_name, reference_number, request_date, status, stock_clerk_name
  ) values (
    p_clinic, p_department, btrim(p_requester), '', p_reference,
    (now() at time zone 'Asia/Manila')::date, 'pending', null
  )
  on conflict (reference_number) do nothing
  returning id into request_id;

  if request_id is null then
    select * into previous
    from public.department_requests
    where reference_number = p_reference;
    if previous.clinic_id = p_clinic and previous.department_id = p_department
      and previous.requester_name = btrim(p_requester) and previous.release_bundle_scans = p_scans
      and previous.status in ('approved', 'done') then
      return previous.id;
    end if;
    raise exception 'This reference already belongs to another request.';
  end if;

  for line in
    select split_part(code, ':', 3)::bigint as stock_id,
           sum(split_part(code, ':', 4)::numeric * count::numeric) as quantity
    from jsonb_each_text(p_scans) as scan(code, count)
    group by 1
    order by 1
  loop
    select unit into stock_unit from public.stock_clinic_items
      where id=line.stock_id and clinic_id::text=p_clinic;
    if stock_unit is null then
      raise exception 'An item from the scan is missing from this clinic.';
    end if;
    insert into public.request_items (request_id, stock_item_id, branch_stock_id, clinic_id, requested_quantity, unit)
    values (request_id, null, line.stock_id, p_clinic, line.quantity, stock_unit);
  end loop;

  update public.department_requests
  set status = 'approved', approved_at = now(), release_bundle_scans = p_scans
  where id = request_id;
  if not found then
    raise exception 'The stock request could not be released.';
  end if;
  return request_id;
end;
$function$;

revoke all on function public.create_scanned_request(text, bigint, text, text, jsonb) from public, anon;
grant execute on function public.create_scanned_request(text, bigint, text, text, jsonb) to authenticated;


create or replace function public.complete_inventory_buffer(p_request_id bigint, p_proof_path text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  req public.inventory_buffer_requests%rowtype;
  line jsonb;
  branch public.stock_clinics%rowtype;
  stock_id bigint;
  qty numeric;
  stock_unit text;
  stock_category text;
  stock_name text;
begin
  select * into req from public.inventory_buffer_requests where id = p_request_id and clinic_id = public.clerk_clinic() for update;
  if not found then raise exception 'Buffer request not found'; end if;
  if req.status <> 'pending' then raise exception 'This request has already been completed'; end if;
  if p_proof_path is null or p_proof_path not like req.clinic_id || '/%' then raise exception 'Attach an approval photo'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'buffer-proof' and name = p_proof_path) then raise exception 'Approval photo was not uploaded'; end if;
  select * into strict branch from public.stock_clinics where directory_id=req.clinic_id;
  perform pg_advisory_xact_lock(hashtext('inventory-buffer:' || req.clinic_id));
  for line in select value from jsonb_array_elements(req.items) loop
    if jsonb_typeof(line->'quantity') is distinct from 'number' then raise exception 'Invalid item quantity'; end if;
    qty := (line->>'quantity')::numeric;
    if qty <= 0 or qty <> trunc(qty) then raise exception 'Quantity must be a positive whole number'; end if;
    stock_unit := trim(line->>'unit'); stock_category := trim(line->>'category'); stock_name := trim(line->>'name');
    if coalesce(length(stock_unit),0) not between 1 and 40 or coalesce(length(stock_category),0) not between 1 and 200 or coalesce(length(stock_name),0) not between 1 and 200 then raise exception 'Item name, category and unit are required'; end if;
    stock_id := null;
    if nullif(line->>'stock_id','') is not null then
      select id into stock_id from public.stock_clinic_items
        where clinic_id=branch.id and id=(line->>'stock_id')::bigint and unit=stock_unit
          and category=stock_category and description=stock_name for update;
      if stock_id is null then raise exception 'Inventory item changed or belongs to another clinic'; end if;
    else
      select id into stock_id from public.stock_clinic_items
        where clinic_id=branch.id and lower(description)=lower(stock_name)
          and lower(category)=lower(stock_category) and lower(unit)=lower(stock_unit)
        order by id limit 1 for update;
      if stock_id is null then
        insert into public.stock_clinic_items(clinic_id,item_id,description,category,unit,clinic_branch)
        values(branch.id,'BUF-'||gen_random_uuid(),stock_name,stock_category,stock_unit,branch.name)
        returning id into stock_id;
      end if;
    end if;
    update public.stock_clinic_items set incoming_quantity=incoming_quantity+qty,
      incoming_amount=incoming_amount+qty*unit_price,ending_quantity=ending_quantity+qty,
      ending_amount=(ending_quantity+qty)*unit_price where id=stock_id and clinic_id=branch.id;
  end loop;
  update public.inventory_buffer_requests set status = 'completed', proof_path = p_proof_path, completed_at = now() where id = req.id;
end;
$$;

revoke all on function public.complete_inventory_buffer(bigint,text) from public,anon,authenticated;
grant execute on function public.complete_inventory_buffer(bigint,text) to authenticated;

create trigger check_request_line before insert on public.request_items
  for each row execute function public.validate_clinic_request_item();
create trigger release_department_stock_on_approval after update of status on public.department_requests
  for each row execute function public.release_department_request_stock_on_approval();

-- Keep request history intact, including during concurrent request creation.
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.request_items'::regclass
                 and conname='request_items_inventory_fk') then
    alter table public.request_items add constraint request_items_inventory_fk
      foreign key (branch_stock_id) references public.stock_clinic_items(id) not valid;
  end if;
end $$;

create or replace function public.delete_inventory_items(p_clinic uuid, p_ids bigint[])
returns integer language plpgsql security definer set search_path = pg_catalog as $$
declare removed integer;
begin
  if p_clinic is null or p_clinic::text is distinct from (auth.jwt()->'app_metadata'->>'stock_clinic')
     or coalesce(cardinality(p_ids),0)=0 then
    raise exception 'Invalid clinic or selection.';
  end if;
  delete from public.stock_clinic_items where clinic_id=p_clinic and id=any(p_ids);
  get diagnostics removed = row_count;
  if removed <> cardinality(p_ids) then
    raise exception 'Inventory changed. Reload Inventory and select again.';
  end if;
  return removed;
end $$;
revoke all on function public.delete_inventory_items(uuid,bigint[]) from public,anon;
grant execute on function public.delete_inventory_items(uuid,bigint[]) to authenticated;

notify pgrst, 'reload schema';
commit;
