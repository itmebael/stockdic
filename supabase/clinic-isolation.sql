-- Apply after stock-directory-upgrade or stock-fresh-install.
begin;
alter view public.scanner_catalog set (security_invoker=true, security_barrier=true);
revoke all on public.scanner_catalog from public, anon;
grant select on public.scanner_catalog to authenticated;
revoke select on public.departments from anon;
drop policy if exists department_list on public.departments;
create policy department_list on public.departments for select to authenticated
  using (clinic_id=(select public.clerk_clinic()));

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

notify pgrst, 'reload schema';
commit;
