-- ADR στοιχεία μεταφοράς (UN, κλάση, ομάδα συσκευασίας) για τις ενεργές πρώτες ύλες,
-- από το MSDS της fagron.com (ενότητα 14) ή χειροκίνητα.
create table if not exists public.adr_materials (
  item text primary key,                 -- κωδικός Atlantis
  description text not null default '',
  cas text,
  msds_name text,                        -- όνομα στη λίστα MSDS της fagron.com
  msds_cas text,
  msds_url text,                         -- PDF (GB)
  msds_url_gr text,                      -- PDF (GR), αν υπάρχει
  match text,                            -- 'cas' | 'name' | 'manual' | null
  match_score real,
  un text,                               -- π.χ. 'UN1170' ή null = όχι επικίνδυνο
  adr_class text,                        -- π.χ. '3', '8', '6.1'
  pg text,                               -- 'I' | 'II' | 'III'
  shipping_name text,                    -- επίσημη ονομασία αποστολής
  status text not null default 'pending' -- pending | msds | not_regulated | not_found | confirmed
    check (status in ('pending','msds','not_regulated','not_found','confirmed')),
  section14 text,                        -- απόσπασμα ενότητας 14 για έλεγχο
  notes text,
  updated_by text,
  updated_at timestamptz not null default now()
);
create index if not exists adr_materials_status on public.adr_materials (status);
alter table public.adr_materials enable row level security;
drop policy if exists adr_materials_all on public.adr_materials;
create policy adr_materials_all on public.adr_materials for all to authenticated using (true) with check (true);
