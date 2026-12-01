-- Δελτία ενδοδιακίνησης (εσωτερικό συνοδευτικό) μεταξύ των αποθηκών μας.
-- Το επίσημο δελτίο αποστολής με ΜΑΡΚ βγαίνει από το ERP· εδώ κρατάμε μόνο τον αριθμό/ΜΑΡΚ του (erp_ref).

create table if not exists public.warehouses (
  id uuid primary key default gen_random_uuid(),
  code text,                                   -- σύντομος κωδικός, π.χ. ΤΡΙΚ
  name text not null,
  address text,
  zip text,
  city text,
  country text not null default 'GR',
  phone text,
  contact text,
  email text,
  notes text,
  is_default boolean not null default false,   -- προεπιλεγμένη αποθήκη αποστολής
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by text
);

create sequence if not exists public.transfer_seq;

create table if not exists public.transfers (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('ΕΔ-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.transfer_seq')::text, 4, '0')),
  doc_date date not null default current_date,
  status text not null default 'draft' check (status in ('draft', 'sent', 'received', 'cancelled')),
  from_wh uuid references public.warehouses (id),
  to_wh uuid references public.warehouses (id),
  reason text not null default 'Διακίνηση μεταξύ εγκαταστάσεων',
  erp_ref text,                                -- αρ. / ΜΑΡΚ επίσημου δελτίου από το ERP
  carrier text,                                -- μεταφορέας / ίδιο μέσο
  vehicle text,                                -- αρ. κυκλοφορίας
  driver text,
  ship_date date,
  pallets numeric,
  packages numeric,
  weight numeric,
  temp text,
  notes text,
  lines jsonb not null default '[]',           -- [{item, description, lot, expiry, qty, unit, position, packages, note}]
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  received_at timestamptz,
  received_by text,
  received_note text
);
create index if not exists transfers_date on public.transfers (doc_date desc);

do $$
declare t text;
begin
  foreach t in array array['warehouses', 'transfers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (true) with check (true)', t || '_all', t);
    execute format('drop trigger if exists %I on public.%I', t || '_signal', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each statement execute function public.logistics_signal()', t || '_signal', t);
  end loop;
end $$;
grant usage on sequence public.transfer_seq to authenticated;

create or replace function public.transfers_touch() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists transfers_touch on public.transfers;
create trigger transfers_touch before update on public.transfers for each row execute function public.transfers_touch();

-- μία μόνο προεπιλεγμένη αποθήκη
create unique index if not exists warehouses_one_default on public.warehouses (is_default) where is_default;
