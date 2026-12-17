-- Απογραφή: κατάσταση καταμέτρησης ανά θέση (για να φαίνεται η πρόοδος).
-- Μια θέση γίνεται «Μετρημένη» όταν δίνεται για μέτρημα (PDF φύλλου καταμέτρησης) ή χειροκίνητα.
create table if not exists public.inventory_counts (
  position text primary key,
  status text not null default 'counted' check (status in ('counted')),
  counted_at timestamptz not null default now(),
  counted_by text,
  sheet text                              -- όνομα αρχείου PDF που τη συμπεριέλαβε
);
alter table public.inventory_counts enable row level security;
drop policy if exists inventory_counts_all on public.inventory_counts;
create policy inventory_counts_all on public.inventory_counts for all to authenticated using (true) with check (true);
