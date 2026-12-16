-- Φόρτωση από το script του υπολογιστή (msds-3): ο κατάλογος MSDS και οι πρώτες ύλες.
-- Ό,τι έχει επιβεβαιωθεί ή διορθωθεί με το χέρι στη σελίδα δεν αλλάζει.
create or replace function public.msds_catalog_upsert(p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into msds_catalog as c (key, name, cas, urls, un, adr_class, pg, shipping_name, regulated, section14, parsed_from, parsed_at, last_seen)
  select r->>'key', r->>'name', nullif(r->>'cas',''), coalesce(r->'urls','{}'::jsonb),
         nullif(r->>'un',''), nullif(r->>'adr_class',''), nullif(r->>'pg',''), nullif(r->>'shipping_name',''),
         (r->>'regulated')::boolean, nullif(r->>'section14',''), nullif(r->>'parsed_from',''),
         case when r ? 'section14' then now() end, now()
  from jsonb_array_elements(p_rows) r
  on conflict (key) do update set
    name = excluded.name, cas = excluded.cas, urls = excluded.urls,
    un = case when excluded.parsed_at is not null then excluded.un else c.un end,
    adr_class = case when excluded.parsed_at is not null then excluded.adr_class else c.adr_class end,
    pg = case when excluded.parsed_at is not null then excluded.pg else c.pg end,
    shipping_name = case when excluded.parsed_at is not null then excluded.shipping_name else c.shipping_name end,
    regulated = case when excluded.parsed_at is not null then excluded.regulated else c.regulated end,
    section14 = coalesce(excluded.section14, c.section14),
    parsed_from = coalesce(excluded.parsed_from, c.parsed_from),
    parsed_at = coalesce(excluded.parsed_at, c.parsed_at),
    last_seen = now();
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.adr_materials_upsert(p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into adr_materials as a (item, description, cas, msds_key, msds_name, msds_cas, msds_url, msds_url_gr, match, match_score,
                                  un, adr_class, pg, shipping_name, status, section14, notes, updated_by, updated_at)
  select r->>'item', coalesce(r->>'description',''), nullif(r->>'cas',''), nullif(r->>'msds_key',''), nullif(r->>'msds_name',''),
         nullif(r->>'msds_cas',''), nullif(r->>'msds_url',''), nullif(r->>'msds_url_gr',''), nullif(r->>'match',''),
         (r->>'match_score')::real, nullif(r->>'un',''), nullif(r->>'adr_class',''), nullif(r->>'pg',''),
         nullif(r->>'shipping_name',''), coalesce(r->>'status','pending'), nullif(r->>'section14',''), nullif(r->>'notes',''), 'msds-sync', now()
  from jsonb_array_elements(p_rows) r
  on conflict (item) do update set
    description = excluded.description,
    msds_key = excluded.msds_key, msds_name = excluded.msds_name, msds_cas = excluded.msds_cas,
    msds_url = excluded.msds_url, msds_url_gr = excluded.msds_url_gr, match = excluded.match, match_score = excluded.match_score,
    un = excluded.un, adr_class = excluded.adr_class, pg = excluded.pg, shipping_name = excluded.shipping_name,
    status = excluded.status, section14 = excluded.section14, notes = coalesce(excluded.notes, a.notes), updated_by = excluded.updated_by, updated_at = now()
  where a.status <> 'confirmed' and coalesce(a.match,'') <> 'manual';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.msds_catalog_upsert(jsonb) from public, anon;
revoke all on function public.adr_materials_upsert(jsonb) from public, anon;
grant execute on function public.msds_catalog_upsert(jsonb) to authenticated;
grant execute on function public.adr_materials_upsert(jsonb) to authenticated;
