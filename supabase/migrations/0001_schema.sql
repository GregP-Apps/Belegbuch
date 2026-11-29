-- Belegbuch 0001: tables, constraints, helper functions, triggers.
-- Run first, in the Supabase SQL editor. Safe to run twice.
--
-- Conventions
--  * Money is whole euro cents (bigint). Dates are `date`, timestamps are `timestamptz`.
--  * Nothing is deleted by the app: receipts are soft-deleted (deleted_at); every foreign key is
--    ON DELETE RESTRICT. (Receipt lines are replaced on edit; the audit log keeps the old lines.)
--  * Errors the app understands are raised with these SQLSTATE codes (message starts with the name):
--      BB403  'forbidden: ...'   -> app error 'forbidden'
--      BB404  'not_found: ...'   -> app error 'not_found'
--      BB422  'invalid: ...'     -> app error 'invalid'
--    Standard codes are mapped by the app as well (42501 -> forbidden, 23xxx / 22xxx -> invalid).

-- ---------------------------------------------------------------------------------------------
-- Master data
-- ---------------------------------------------------------------------------------------------

-- One row per person who may use the app. Created by an admin (see docs/supabase-einrichtung.md),
-- never by a sign-up trigger. Whoever has no row here can read and write nothing.
create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete restrict,
  name       text not null check (length(btrim(name)) > 0),
  role       text not null check (role in ('admin', 'member')),
  lang       text not null default 'de' check (lang in ('de', 'ru')),
  created_at timestamptz not null default now()
);

-- "Paid by" list; independent of user accounts. `ord` keeps the order of creation.
create table if not exists public.payers (
  id     uuid primary key default gen_random_uuid(),
  name   text not null check (length(btrim(name)) > 0),
  active boolean not null default true,
  ord    bigint generated always as identity
);

create table if not exists public.properties (
  id      uuid primary key default gen_random_uuid(),
  name    text not null check (length(btrim(name)) > 0),
  address text not null default '',
  active  boolean not null default true,
  ord     bigint generated always as identity
);

create table if not exists public.categories (
  id            uuid primary key default gen_random_uuid(),
  name_de       text not null check (length(btrim(name_de)) > 0),
  name_ru       text not null check (length(btrim(name_ru)) > 0),
  booking_class text not null default '',
  active        boolean not null default true,
  sort          integer not null
);

create table if not exists public.tax_rates (
  rate numeric(5, 2) primary key check (rate >= 0 and rate <= 100)
);

-- ---------------------------------------------------------------------------------------------
-- Receipts
-- ---------------------------------------------------------------------------------------------

create sequence if not exists public.receipts_seq_no_seq as bigint minvalue 1 start 1 no cycle;

create table if not exists public.receipts (
  id             uuid primary key default gen_random_uuid(),
  -- A sequence never hands out a number twice. Numbers burnt by a rolled-back create leave gaps.
  seq_no         bigint not null unique default nextval('public.receipts_seq_no_seq'),
  client_key     uuid not null unique,
  supplier       text not null default '',
  invoice_date   date,
  invoice_no     text not null default '',
  property_id    uuid references public.properties (id) on delete restrict,
  payer_id       uuid references public.payers (id) on delete restrict,
  payment_date   date,
  payment_method text not null default '' check (payment_method in ('', 'cash', 'card', 'transfer')),
  note           text not null default '',
  status         text not null default 'unchecked' check (status in ('draft', 'unchecked', 'checked')),
  created_by     uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  created_at     timestamptz not null default now(),
  updated_by     uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz,
  -- Only drafts may be incomplete. (At least one line is checked by a deferred trigger below.)
  constraint receipts_non_draft_complete check (
    status = 'draft'
    or (property_id is not null and payer_id is not null and invoice_date is not null and payment_date is not null)
  )
);
create index if not exists receipts_payment_date_idx on public.receipts (payment_date);
create index if not exists receipts_property_idx on public.receipts (property_id);

create table if not exists public.receipt_lines (
  id          uuid primary key default gen_random_uuid(),
  receipt_id  uuid not null references public.receipts (id) on delete restrict,
  pos         integer not null check (pos >= 1),
  net_cents   bigint not null,
  tax_rate    numeric(5, 2) not null check (tax_rate >= 0 and tax_rate <= 100),
  tax_cents   bigint not null,
  gross_cents bigint not null,
  -- Null only on drafts: batch recognition stores amounts before anybody chose a category.
  -- A receipt that is not a draft needs a category on every line (deferred trigger below).
  category_id uuid references public.categories (id) on delete restrict,
  label       text not null default '',
  unique (receipt_id, pos)
);
create index if not exists receipt_lines_category_idx on public.receipt_lines (category_id);

create table if not exists public.receipt_files (
  id         uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts (id) on delete restrict,
  pos        integer not null check (pos >= 1),
  path       text not null unique,
  mime       text not null default '',
  name       text not null default '',
  unique (receipt_id, pos),
  constraint receipt_files_path_check check (
    path like ('receipts/' || receipt_id::text || '/%')
  )
);

create table if not exists public.documents (
  id         uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties (id) on delete restrict,
  title      text not null check (length(btrim(title)) > 0),
  kind       text not null check (kind in ('lease', 'purchase', 'authority', 'plan', 'insurance', 'other')),
  doc_date   date,
  note       text not null default '',
  file_path  text not null unique,
  file_mime  text not null default '',
  file_name  text not null default '',
  created_by uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint documents_path_check check (file_path like ('documents/' || id::text || '.%'))
);
create index if not exists documents_property_idx on public.documents (property_id);

-- Written only by the triggers below; `changes` is {field: [old, new]} with camelCase field names
-- (the shape the app shows), plus a single 'lines' entry when the lines differ.
create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  receipt_id uuid not null references public.receipts (id) on delete restrict,
  at         timestamptz not null default now(),
  user_id    uuid references public.profiles (id) on delete restrict,
  action     text not null check (action in ('create', 'update', 'check', 'uncheck', 'delete')),
  changes    jsonb not null default '{}'::jsonb,
  txid       bigint not null default txid_current()
);
create index if not exists audit_log_receipt_idx on public.audit_log (receipt_id, id);

-- ---------------------------------------------------------------------------------------------
-- Helpers used by policies and functions
-- ---------------------------------------------------------------------------------------------

-- SECURITY DEFINER so that they can read `profiles` whatever the policies on it say.
-- They only answer questions about the caller (auth.uid()).
create or replace function public.is_profile_holder() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid())
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
$$;

-- ---------------------------------------------------------------------------------------------
-- Receipts: guard, audit, completeness
-- ---------------------------------------------------------------------------------------------

-- Fields that make up the audit "update" entry, with the names and empty-value convention
-- (empty string instead of null) of the app's Receipt type.
create or replace function public.receipt_audit_fields(r public.receipts) returns jsonb
language sql immutable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'supplier', r.supplier,
    'invoiceDate', coalesce(to_char(r.invoice_date, 'YYYY-MM-DD'), ''),
    'invoiceNo', r.invoice_no,
    'propertyId', coalesce(r.property_id::text, ''),
    'payerId', coalesce(r.payer_id::text, ''),
    'paymentDate', coalesce(to_char(r.payment_date, 'YYYY-MM-DD'), ''),
    'paymentMethod', r.payment_method,
    'note', r.note,
    'status', r.status
  )
$$;

-- The lines of a receipt as the app's Line objects, in order (a missing category is '').
create or replace function public.receipt_lines_json(rid uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'netCents', l.net_cents,
    'taxRate', l.tax_rate,
    'taxCents', l.tax_cents,
    'grossCents', l.gross_cents,
    'categoryId', coalesce(l.category_id::text, ''),
    'label', nullif(l.label, '')
  )) order by l.pos), '[]'::jsonb)
  from public.receipt_lines l where l.receipt_id = rid
$$;

-- BEFORE UPDATE on receipts: keep identity columns fixed, stamp who/when, refuse changes to
-- a deleted receipt.
create or replace function public.receipts_before_update() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if old.deleted_at is not null then
    raise exception 'not_found: receipt is deleted' using errcode = 'BB404';
  end if;
  if new.id is distinct from old.id
     or new.seq_no is distinct from old.seq_no
     or new.client_key is distinct from old.client_key
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'forbidden: identity columns cannot change' using errcode = 'BB403';
  end if;
  if new.deleted_at is distinct from old.deleted_at then
    new.deleted_at := now();
  end if;
  -- One rule for every path (set_checked, update_receipt, direct UPDATE): a draft is not checked,
  -- and a receipt that is no longer a draft does not turn back into one (it would vanish from the
  -- list and the statistics).
  if (old.status = 'draft' and new.status = 'checked') or (old.status <> 'draft' and new.status = 'draft') then
    raise exception 'invalid: a draft cannot be checked, a receipt cannot become a draft again' using errcode = 'BB422';
  end if;
  new.updated_by := coalesce(auth.uid(), old.updated_by);
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists receipts_before_update on public.receipts;
create trigger receipts_before_update before update on public.receipts
  for each row execute function public.receipts_before_update();

-- AFTER INSERT/UPDATE on receipts: one audit row per create / update / check / uncheck / delete.
create or replace function public.receipts_audit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  act text;
  changes jsonb := '{}'::jsonb;
  old_f jsonb;
  new_f jsonb;
  k text;
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (receipt_id, user_id, action) values (new.id, auth.uid(), 'create');
    return new;
  end if;

  if old.deleted_at is null and new.deleted_at is not null then
    act := 'delete';
  elsif old.status <> 'checked' and new.status = 'checked' then
    act := 'check';
  elsif old.status = 'checked' and new.status <> 'checked' then
    act := 'uncheck';
  else
    act := 'update';
  end if;

  if act in ('update', 'check', 'uncheck') then
    old_f := public.receipt_audit_fields(old);
    new_f := public.receipt_audit_fields(new);
    for k in select jsonb_object_keys(new_f) loop
      if old_f -> k is distinct from new_f -> k and not (act <> 'update' and k = 'status') then
        changes := changes || jsonb_build_object(k, jsonb_build_array(old_f -> k, new_f -> k));
      end if;
    end loop;
  end if;

  insert into public.audit_log (receipt_id, user_id, action, changes)
  values (new.id, auth.uid(), act, changes);
  return new;
end $$;

drop trigger if exists receipts_audit on public.receipts;
create trigger receipts_audit after insert or update on public.receipts
  for each row execute function public.receipts_audit();

-- Lines audit, in two steps so that a whole replacement of the lines becomes ONE 'lines' entry:
--  1. BEFORE any change to a receipt's lines in a transaction, remember how they looked
--     (transaction-local setting belegbuch.ol_<receipt id>).
--  2. At COMMIT (deferred trigger), compare with the final lines; if different, add
--     'lines': [old, new] to the audit row this transaction wrote for the receipt (or write one).
create or replace function public.receipt_lines_capture() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  rid uuid := coalesce(new.receipt_id, old.receipt_id);
  setting text := 'belegbuch.ol_' || replace(rid::text, '-', '_');
begin
  if tg_op = 'UPDATE' and new.receipt_id is distinct from old.receipt_id then
    raise exception 'forbidden: a line cannot move to another receipt' using errcode = 'BB403';
  end if;
  if coalesce(current_setting(setting, true), '') = '' then
    perform set_config(setting, public.receipt_lines_json(rid)::text, true);
  end if;
  return coalesce(new, old);
end $$;

drop trigger if exists receipt_lines_capture on public.receipt_lines;
create trigger receipt_lines_capture before insert or update or delete on public.receipt_lines
  for each row execute function public.receipt_lines_capture();

create or replace function public.receipt_lines_audit_flush() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  rid uuid := coalesce(new.receipt_id, old.receipt_id);
  setting text := 'belegbuch.ol_' || replace(rid::text, '-', '_');
  old_lines jsonb := nullif(current_setting(setting, true), '')::jsonb;
  new_lines jsonb;
  entry record;
begin
  if old_lines is null then
    return null; -- already handled by an earlier row of this transaction
  end if;
  perform set_config(setting, '', true);
  new_lines := public.receipt_lines_json(rid);
  if new_lines = old_lines then
    return null;
  end if;

  select a.id, a.action into entry from public.audit_log a
  where a.receipt_id = rid and a.txid = txid_current()
  order by a.id desc limit 1;

  if not found then
    insert into public.audit_log (receipt_id, user_id, action, changes)
    values (rid, auth.uid(), 'update', jsonb_build_object('lines', jsonb_build_array(old_lines, new_lines)));
  elsif entry.action <> 'create' then
    update public.audit_log set changes = changes || jsonb_build_object('lines', jsonb_build_array(old_lines, new_lines))
    where id = entry.id;
  end if;
  return null;
end $$;

drop trigger if exists receipt_lines_audit_flush on public.receipt_lines;
create constraint trigger receipt_lines_audit_flush after insert or update or delete on public.receipt_lines
  deferrable initially deferred for each row execute function public.receipt_lines_audit_flush();

-- A receipt that is not a draft needs at least one line, and a category on every line. Checked at
-- COMMIT so that the receipt and its lines can be written in any order inside one transaction.
create or replace function public.receipts_require_lines() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  rid uuid;
  st text;
begin
  if tg_table_name = 'receipts' then
    rid := new.id;
  else
    rid := coalesce(new.receipt_id, old.receipt_id);
  end if;
  select r.status into st from public.receipts r where r.id = rid;
  if st is not null and st <> 'draft'
     and not exists (select 1 from public.receipt_lines l where l.receipt_id = rid) then
    raise exception 'invalid: a receipt needs at least one line' using errcode = 'BB422';
  end if;
  if st is not null and st <> 'draft'
     and exists (select 1 from public.receipt_lines l where l.receipt_id = rid and l.category_id is null) then
    raise exception 'invalid: every line of a receipt needs a category' using errcode = 'BB422';
  end if;
  return null;
end $$;

drop trigger if exists receipts_require_lines on public.receipts;
create constraint trigger receipts_require_lines after insert or update on public.receipts
  deferrable initially deferred for each row execute function public.receipts_require_lines();

drop trigger if exists receipt_lines_require_lines on public.receipt_lines;
create constraint trigger receipt_lines_require_lines after insert or update or delete on public.receipt_lines
  deferrable initially deferred for each row execute function public.receipts_require_lines();
