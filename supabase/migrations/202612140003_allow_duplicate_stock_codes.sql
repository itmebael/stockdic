begin;
drop index if exists public.stock_clinic_items_code;
create index stock_clinic_items_code on public.stock_clinic_items (clinic_id, lower(btrim(item_id)));
commit;
