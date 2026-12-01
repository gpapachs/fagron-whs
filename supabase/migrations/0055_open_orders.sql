-- Λίστα Pending / Open orders (Excel) για σύγκριση με τις λίστες του WMS. Κρατάμε μόνο το τελευταίο ανέβασμα.
create table if not exists public.open_orders_upload (
  id int primary key default 1 check (id = 1),
  file_name text,
  headers jsonb not null default '[]',
  rows jsonb not null default '[]',
  row_count int not null default 0,
  uploaded_by text,
  uploaded_at timestamptz not null default now()
);
alter table public.open_orders_upload enable row level security;
drop policy if exists open_orders_upload_all on public.open_orders_upload;
create policy open_orders_upload_all on public.open_orders_upload for all to authenticated using (true) with check (true);
