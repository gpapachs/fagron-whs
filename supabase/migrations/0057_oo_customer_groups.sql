-- Ομάδες πελατών για τη σελίδα Open orders (κοινές για όλους). members: [{ code, name }]
create table if not exists public.oo_customer_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  members jsonb not null default '[]',
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.oo_customer_groups enable row level security;
drop policy if exists oo_customer_groups_all on public.oo_customer_groups;
create policy oo_customer_groups_all on public.oo_customer_groups for all to authenticated using (true) with check (true);
