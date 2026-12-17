-- ADR: η φόρτωση ενημερώνει και το CAS (από το Excel υλικών)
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
    description = excluded.description, cas = coalesce(excluded.cas, a.cas),
    msds_key = excluded.msds_key, msds_name = excluded.msds_name, msds_cas = excluded.msds_cas,
    msds_url = excluded.msds_url, msds_url_gr = excluded.msds_url_gr, match = excluded.match, match_score = excluded.match_score,
    un = excluded.un, adr_class = excluded.adr_class, pg = excluded.pg, shipping_name = excluded.shipping_name,
    status = excluded.status, section14 = excluded.section14, notes = coalesce(excluded.notes, a.notes), updated_by = excluded.updated_by, updated_at = now()
  where a.status <> 'confirmed' and coalesce(a.match,'') <> 'manual';
  get diagnostics n = row_count;
  return n;
end $$;
