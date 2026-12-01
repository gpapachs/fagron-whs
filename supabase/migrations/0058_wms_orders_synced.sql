-- WMS: «συγχρονισμένο» (isSynced: η λίστα πέρασε στο ERP) για τις λίστες SALEXPORTCL.
alter table public.wms_orders add column if not exists is_synced boolean;

create or replace function public.wms_orders_upsert(p_rows jsonb)
returns integer language plpgsql security definer set search_path = public as $function$
declare n int;
begin
  if auth.uid() is null then raise exception 'Απαιτείται σύνδεση'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Λάθος μορφή'; end if;
  insert into public.wms_orders (id, order_id, list_no, doc_type, doc_no, erp_code, order_date, customer, item, lot, sn,
                                 qty, init_qty, from_pos, to_pos, wms_status, line_no, picker, is_completed, is_strict,
                                 customer_city, customer_zip, customer_vat, is_abroad, comments, is_collecting, is_synced, synced_at)
  select distinct on (trim(r->>'id'))
         trim(r->>'id'), coalesce(trim(r->>'order_id'), ''), coalesce(trim(r->>'list_no'), ''), coalesce(trim(r->>'doc_type'), ''),
         coalesce(trim(r->>'doc_no'), ''), coalesce(trim(r->>'erp_code'), ''), nullif(r->>'order_date', '')::timestamptz,
         coalesce(trim(r->>'customer'), ''), upper(coalesce(trim(r->>'item'), '')), coalesce(trim(r->>'lot'), ''),
         coalesce(trim(r->>'sn'), ''), nullif(r->>'qty', '')::numeric, nullif(r->>'init_qty', '')::numeric,
         coalesce(trim(r->>'from_pos'), ''), coalesce(trim(r->>'to_pos'), ''), coalesce(trim(r->>'wms_status'), ''),
         nullif(r->>'line_no', '')::numeric::int, coalesce(trim(r->>'picker'), ''),
         coalesce((r->>'is_completed')::boolean, false), coalesce((r->>'is_strict')::boolean, false),
         coalesce(trim(r->>'customer_city'), ''), coalesce(trim(r->>'customer_zip'), ''), coalesce(trim(r->>'customer_vat'), ''),
         coalesce((r->>'is_abroad')::boolean, false), coalesce(trim(r->>'comments'), ''),
         coalesce((r->>'is_collecting')::boolean, false), (r->>'is_synced')::boolean, now()
  from jsonb_array_elements(p_rows) t(r)
  where coalesce(trim(r->>'id'), '') <> ''
  on conflict (id) do update set
    order_id = excluded.order_id, list_no = excluded.list_no, doc_type = excluded.doc_type, doc_no = excluded.doc_no,
    erp_code = excluded.erp_code, order_date = excluded.order_date, customer = excluded.customer, item = excluded.item,
    lot = excluded.lot, sn = excluded.sn, qty = excluded.qty, init_qty = excluded.init_qty, from_pos = excluded.from_pos,
    to_pos = excluded.to_pos, wms_status = excluded.wms_status, line_no = excluded.line_no,
    picker = case when excluded.picker <> '' then excluded.picker else wms_orders.picker end,
    is_completed = excluded.is_completed, is_strict = excluded.is_strict,
    customer_city = excluded.customer_city, customer_zip = excluded.customer_zip, customer_vat = excluded.customer_vat,
    is_abroad = excluded.is_abroad, comments = excluded.comments, is_collecting = excluded.is_collecting,
    is_synced = coalesce(excluded.is_synced, wms_orders.is_synced), synced_at = now();
  get diagnostics n = row_count;
  return n;
end;
$function$;

-- ελαφριά ενημέρωση κατάστασης ανά λίστα (κεφαλίδα): [{ order_id, is_synced, is_completed, wms_status }]
create or replace function public.wms_orders_status(p_rows jsonb)
returns integer language plpgsql security definer set search_path = public as $function$
declare n int;
begin
  if auth.uid() is null then raise exception 'Απαιτείται σύνδεση'; end if;
  update public.wms_orders o set
    is_synced = (r->>'is_synced')::boolean,
    is_completed = coalesce((r->>'is_completed')::boolean, o.is_completed),
    wms_status = coalesce(nullif(r->>'wms_status', ''), o.wms_status)
  from jsonb_array_elements(p_rows) t(r)
  where o.order_id = trim(r->>'order_id')
    and (o.is_synced is distinct from (r->>'is_synced')::boolean
         or o.is_completed is distinct from coalesce((r->>'is_completed')::boolean, o.is_completed)
         or o.wms_status is distinct from coalesce(nullif(r->>'wms_status', ''), o.wms_status));
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.wms_live (key, at, items, n) values ('orders_sync', now(), '{}', n)
    on conflict (key) do update set at = now(), n = excluded.n;
  end if;
  return n;
end;
$function$;
revoke all on function public.wms_orders_status(jsonb) from public, anon;
grant execute on function public.wms_orders_status(jsonb) to authenticated;
create index if not exists wms_orders_order_idx on public.wms_orders (order_id);
