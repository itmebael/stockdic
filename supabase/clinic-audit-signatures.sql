begin;

create table if not exists public.clinic_audit_signatures (
  clinic_id uuid primary key references public.stock_clinics(id) on delete cascade,
  png text not null check (
    length(png) between 34 and 900000
    and png ~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$'
  )
);

alter table public.clinic_audit_signatures enable row level security;
revoke all on public.clinic_audit_signatures from public, anon, authenticated;
grant select, insert, update, delete on public.clinic_audit_signatures to authenticated;

drop policy if exists clinic_signature on public.clinic_audit_signatures;
create policy clinic_signature on public.clinic_audit_signatures
  for all to authenticated
  using (clinic_id::text = (select public.clerk_clinic()))
  with check (clinic_id::text = (select public.clerk_clinic()));

notify pgrst, 'reload schema';
commit;
