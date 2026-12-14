begin;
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
