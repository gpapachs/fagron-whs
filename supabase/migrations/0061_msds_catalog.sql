-- Λίστα MSDS της fagron.com + ό,τι διαβάστηκε από την ενότητα 14 κάθε PDF.
-- Κρατιέται μόνιμα: σε επόμενη ενημέρωση κατεβαίνουν μόνο νέα / αλλαγμένα MSDS.
create table if not exists public.msds_catalog (
  key text primary key,            -- cas|όνομα (πεζά)
  name text not null,
  cas text,
  urls jsonb not null default '{}', -- { "GB": "https://…pdf", "GR": "…", … }
  un text,
  adr_class text,
  pg text,
  shipping_name text,
  regulated boolean,               -- false = «not regulated / not dangerous goods»
  section14 text,
  parsed_from text,                -- URL του PDF που διαβάστηκε
  parsed_at timestamptz,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists msds_catalog_cas on public.msds_catalog (cas);
alter table public.msds_catalog enable row level security;
drop policy if exists msds_catalog_all on public.msds_catalog;
create policy msds_catalog_all on public.msds_catalog for all to authenticated using (true) with check (true);
alter table public.adr_materials add column if not exists msds_key text references public.msds_catalog(key) on delete set null;
