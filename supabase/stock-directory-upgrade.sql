-- Run ONCE on a project that already installed the previous Stock SQL.
-- Keeps all existing records. The interface lists only signup-created clinics.
-- Existing accounts tied to retired preset IDs are not reassigned to any new clinic.
begin;
set local search_path = public, pg_catalog;
create or replace function public.clerk_clinic() returns text language sql stable
set search_path = '' as $$
  select auth.jwt()->'app_metadata'->>'stock_clinic'
$$;
revoke all on function public.clerk_clinic() from public,anon;
grant execute on function public.clerk_clinic() to authenticated;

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

-- Retire the old reserved name check, without deleting any clinic.
alter table public.stock_clinics drop constraint if exists stock_clinics_name_key_check;
alter table public.stock_clinics add constraint nonempty_clinic_key check(name_key <> '');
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

revoke select on public.departments from anon;
drop policy if exists department_list on public.departments;
create policy department_list on public.departments for select to authenticated
  using (clinic_id=(select public.clerk_clinic()));

-- NOT VALID preserves historical IDs while enforcing the new directory on future writes.
alter table public.departments drop constraint departments_clinic_id_fkey;
alter table public.departments add constraint departments_directory_fk foreign key(clinic_id)
  references public.stock_clinics(directory_id) not valid;
alter table public.department_requests drop constraint department_requests_clinic_id_fkey;
alter table public.department_requests add constraint department_requests_directory_fk foreign key(clinic_id)
  references public.stock_clinics(directory_id) not valid;
alter table public.vaccine_dr_requests drop constraint vaccine_dr_requests_clinic_id_fkey;
alter table public.vaccine_dr_requests add constraint vaccine_dr_requests_directory_fk foreign key(clinic_id)
  references public.stock_clinics(directory_id) not valid;
alter table public.inventory_buffer_requests drop constraint inventory_buffer_requests_clinic_id_fkey;
alter table public.inventory_buffer_requests add constraint inventory_buffer_requests_directory_fk foreign key(clinic_id)
  references public.stock_clinics(directory_id) not valid;
drop policy if exists receipt_camera_upload on storage.objects;
-- Old public scanner tables are no longer used. Restrict anonymous access to the new catalog.
do $$
declare branch regclass;
begin
  for branch in select c.oid::regclass from pg_class c join pg_namespace n on c.relnamespace=n.oid
    where n.nspname='public' and c.relkind='r' and exists (
      select 1 from pg_policy p where p.polrelid=c.oid and p.polname='scanner_catalog'
    )
  loop
    execute format('revoke select(id,description,unit,ending_quantity) on %s from anon', branch);
  end loop;
end $$;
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


notify pgrst, 'reload schema';
commit;
