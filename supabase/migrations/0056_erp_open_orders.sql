-- Ανοιχτές παραγγελίες από το ERP (Atlantis, βάση kertus) — στιγμιότυπο που αντικαθίσταται από το sync του PC.
-- ΜΟΝΟ ανάγνωση από το ERP· εδώ κρατάμε τις γραμμές με ανοιχτό υπόλοιπο (PRIMARYQTY − DELIVEREDPRIMARYQTY > 0).
create table if not exists public.erp_open_orders (
  line_id bigint primary key,           -- STORETRADELINES.ID
  ftr_id bigint not null,                -- FINTRADE.ID
  doc text not null,                     -- TRADECODE (π.χ. 00ΠΑΡ0054190)
  series text,                           -- DOCSERIES.CODE (00ΠΑΡ / 00WOR / 00FLO …)
  doc_date date,
  requested text,                        -- zrequesteddate (γραμμής ή κεφαλίδας)
  po text,                               -- JUSTIFICATION
  kind text,                             -- C = πελάτης, S = προμηθευτής
  partner_code text,
  partner_name text,
  country text,
  item text,
  description text,
  qty numeric,
  delivered numeric,
  pending numeric,
  line_no int,
  synced_at timestamptz not null
);
create index if not exists erp_open_orders_doc on public.erp_open_orders (doc);
alter table public.erp_open_orders enable row level security;
drop policy if exists erp_open_orders_read on public.erp_open_orders;
create policy erp_open_orders_read on public.erp_open_orders for select to authenticated using (true);

create or replace function public.erp_orders_upload(p_rows jsonb, p_run timestamptz)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'Απαιτείται σύνδεση'; end if;
  insert into public.erp_open_orders as e (line_id, ftr_id, doc, series, doc_date, requested, po, kind, partner_code, partner_name, country, item, description, qty, delivered, pending, line_no, synced_at)
  select (r->>'line_id')::bigint, (r->>'ftr_id')::bigint, upper(replace(r->>'doc', ' ', '')), nullif(trim(r->>'series'), ''),
         nullif(r->>'doc_date', '')::date, nullif(trim(r->>'requested'), ''), nullif(trim(r->>'po'), ''), nullif(r->>'kind', ''),
         nullif(trim(r->>'partner_code'), ''), nullif(trim(r->>'partner_name'), ''), nullif(trim(r->>'country'), ''),
         nullif(trim(r->>'item'), ''), nullif(trim(r->>'description'), ''),
         nullif(r->>'qty', '')::numeric, nullif(r->>'delivered', '')::numeric, nullif(r->>'pending', '')::numeric,
         nullif(r->>'line_no', '')::int, p_run
  from jsonb_array_elements(p_rows) r
  where coalesce(r->>'line_id', '') ~ '^\d+$' and coalesce(r->>'doc', '') <> ''
  on conflict (line_id) do update set ftr_id = excluded.ftr_id, doc = excluded.doc, series = excluded.series, doc_date = excluded.doc_date,
    requested = excluded.requested, po = excluded.po, kind = excluded.kind, partner_code = excluded.partner_code, partner_name = excluded.partner_name,
    country = excluded.country, item = excluded.item, description = excluded.description, qty = excluded.qty, delivered = excluded.delivered,
    pending = excluded.pending, line_no = excluded.line_no, synced_at = excluded.synced_at;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.erp_orders_prune(p_run timestamptz)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'Απαιτείται σύνδεση'; end if;
  delete from public.erp_open_orders where synced_at < p_run;
  get diagnostics n = row_count;
  insert into public.wms_live (key, at, items, n) values ('erp_orders', now(), '{}', 0)
  on conflict (key) do update set at = now(), n = public.wms_live.n + 1;
  return n;
end $$;

revoke all on function public.erp_orders_upload(jsonb, timestamptz) from public, anon;
revoke all on function public.erp_orders_prune(timestamptz) from public, anon;
grant execute on function public.erp_orders_upload(jsonb, timestamptz) to authenticated;
grant execute on function public.erp_orders_prune(timestamptz) to authenticated;
