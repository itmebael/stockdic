begin;

create or replace function public.register_stock_clinic()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.raw_app_meta_data ? 'new_clinic_name' then return new; end if;
  end if;
  insert into public.stock_clinics(id, name, color) values (
    (new.raw_app_meta_data->>'stock_clinic')::uuid,
    new.raw_app_meta_data->>'new_clinic_name',
    new.raw_app_meta_data->>'new_clinic_color'
  ) on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.register_stock_clinic() from public, anon, authenticated;
drop trigger if exists create_stock_clinic on auth.users;
create trigger create_stock_clinic
after insert or update of raw_app_meta_data on auth.users
for each row when (new.raw_app_meta_data ? 'new_clinic_name')
execute function public.register_stock_clinic();

-- Keep existing clinics. For repeated attempts prefer the newest account.
insert into public.stock_clinics(id, name, color)
select (m->>'stock_clinic')::uuid, m->>'new_clinic_name', m->>'new_clinic_color'
from (select raw_app_meta_data as m, created_at, id from auth.users
      where deleted_at is null) u
where m->>'stock_clinic' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  and length(btrim(m->>'new_clinic_name')) between 1 and 80
  and m->>'new_clinic_color' ~ '^#[0-9a-fA-F]{6}$'
order by created_at desc nulls last, id
on conflict do nothing;

commit;
select count(*) as registered_clinics from public.stock_clinics;
