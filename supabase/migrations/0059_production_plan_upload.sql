-- Πλάνο παραγωγής (Excel) για τη σύγκριση στο Open orders. Κρατάμε μόνο το τελευταίο ανέβασμα.
create table if not exists public.production_plan_upload (
  id int primary key default 1 check (id = 1),
  file_name text,
  headers jsonb not null default '[]',
  rows jsonb not null default '[]',
  row_count int not null default 0,
  uploaded_by text,
  uploaded_at timestamptz not null default now()
);
alter table public.production_plan_upload enable row level security;
drop policy if exists production_plan_upload_all on public.production_plan_upload;
create policy production_plan_upload_all on public.production_plan_upload for all to authenticated using (true) with check (true);
