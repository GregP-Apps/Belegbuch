-- Belegbuch 0002: row level security, privileges, storage, and the functions the app calls.
-- Run second. Safe to run twice.
--
-- Rules in short
--  * Deny by default. Whoever has no row in `profiles` (or is not signed in) gets nothing.
--  * Every signed-in profile holder reads everything, except other people's profile rows.
--  * Receipts: any holder may create. Change / soft-delete: admin, or the member who created the
--    receipt as long as it is not checked. Only admin sets or clears status 'checked'.
--  * Payers, properties, categories, tax rates: written by admin only. Documents: any holder adds,
--    admin deletes.
--  * audit_log: written by triggers only.
--  * A member can change only `profiles.lang` of their own row (column privilege).

-- ---------------------------------------------------------------------------------------------
-- Privileges: nothing for `anon`, only what is needed for `authenticated`
-- ---------------------------------------------------------------------------------------------

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from public, anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from public, anon;

revoke all on all tables in schema public from authenticated;
grant select on public.profiles, public.payers, public.properties, public.categories,
  public.tax_rates, public.receipts, public.receipt_lines, public.receipt_files,
  public.documents, public.audit_log to authenticated;
grant update (lang) on public.profiles to authenticated;
grant insert, update on public.payers, public.properties, public.categories to authenticated;
grant insert, delete on public.tax_rates to authenticated;
-- No delete: soft delete only. Insert covers only the columns a client may choose; seq_no, created_at,
-- updated_by, updated_at and deleted_at always come from defaults (a forged value gives 42501).
grant insert (id, client_key, supplier, invoice_date, invoice_no, property_id, payer_id, payment_date,
  payment_method, note, status, created_by) on public.receipts to authenticated;
grant update on public.receipts to authenticated;
grant insert, update, delete on public.receipt_lines to authenticated;
grant insert on public.receipt_files to authenticated;
grant insert (id, property_id, title, kind, doc_date, note, file_path, file_mime, file_name, created_by)
  on public.documents to authenticated;     -- created_at is always the default
grant delete on public.documents to authenticated;
grant usage on sequence public.receipts_seq_no_seq to authenticated;
grant execute on function public.is_profile_holder(), public.is_admin() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------------

alter table public.profiles      enable row level security;
alter table public.payers        enable row level security;
alter table public.properties    enable row level security;
alter table public.categories    enable row level security;
alter table public.tax_rates     enable row level security;
alter table public.receipts      enable row level security;
alter table public.receipt_lines enable row level security;
alter table public.receipt_files enable row level security;
alter table public.documents     enable row level security;
alter table public.audit_log     enable row level security;

-- profiles: you see your own row; you may change your own `lang` (column privilege above).
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select to authenticated
  using (id = auth.uid());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- master data: read for holders, write for admin
do $$
declare t text;
begin
  foreach t in array array['payers', 'properties', 'categories', 'tax_rates'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_profile_holder())',
      t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.is_admin())',
      t || '_insert', t);
  end loop;
  foreach t in array array['payers', 'properties', 'categories'] loop
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.is_admin()) with check (public.is_admin())',
      t || '_update', t);
  end loop;
end $$;
drop policy if exists tax_rates_delete on public.tax_rates;
create policy tax_rates_delete on public.tax_rates for delete to authenticated
  using (public.is_admin());

-- receipts
drop policy if exists receipts_select on public.receipts;
create policy receipts_select on public.receipts for select to authenticated
  using (public.is_profile_holder());

drop policy if exists receipts_insert on public.receipts;
create policy receipts_insert on public.receipts for insert to authenticated
  with check (public.is_profile_holder() and created_by = auth.uid() and status <> 'checked');

-- Who may change a receipt: admin, or the creator while it is not checked. The same expression
-- is the WITH CHECK, so a member can never write status 'checked' (nor hand the receipt on).
drop policy if exists receipts_update on public.receipts;
create policy receipts_update on public.receipts for update to authenticated
  using (public.is_admin() or (public.is_profile_holder() and created_by = auth.uid() and status <> 'checked'))
  with check (public.is_admin() or (public.is_profile_holder() and created_by = auth.uid() and status <> 'checked'));
-- (no delete policy: receipts are never deleted physically)

-- receipt_lines / receipt_files: readable by holders; writable while the parent is editable.
create or replace function public.can_edit_receipt(rid uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.receipts r
    where r.id = rid and r.deleted_at is null
      and (public.is_admin() or (public.is_profile_holder() and r.created_by = auth.uid() and r.status <> 'checked'))
  )
$$;
revoke all on function public.can_edit_receipt(uuid) from public, anon;
grant execute on function public.can_edit_receipt(uuid) to authenticated;

drop policy if exists receipt_lines_select on public.receipt_lines;
create policy receipt_lines_select on public.receipt_lines for select to authenticated
  using (public.is_profile_holder());
drop policy if exists receipt_lines_insert on public.receipt_lines;
create policy receipt_lines_insert on public.receipt_lines for insert to authenticated
  with check (public.can_edit_receipt(receipt_id));
drop policy if exists receipt_lines_update on public.receipt_lines;
create policy receipt_lines_update on public.receipt_lines for update to authenticated
  using (public.can_edit_receipt(receipt_id)) with check (public.can_edit_receipt(receipt_id));
drop policy if exists receipt_lines_delete on public.receipt_lines;
create policy receipt_lines_delete on public.receipt_lines for delete to authenticated
  using (public.can_edit_receipt(receipt_id));

drop policy if exists receipt_files_select on public.receipt_files;
create policy receipt_files_select on public.receipt_files for select to authenticated
  using (public.is_profile_holder());
drop policy if exists receipt_files_insert on public.receipt_files;
create policy receipt_files_insert on public.receipt_files for insert to authenticated
  with check (public.can_edit_receipt(receipt_id));

-- documents
drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated
  using (public.is_profile_holder());
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated
  with check (public.is_profile_holder() and created_by = auth.uid());
drop policy if exists documents_delete on public.documents;
create policy documents_delete on public.documents for delete to authenticated
  using (public.is_admin());

-- audit_log: read only for holders; the triggers (security definer) write.
drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log for select to authenticated
  using (public.is_profile_holder());

-- ---------------------------------------------------------------------------------------------
-- Functions the app calls (supabase.rpc). SECURITY INVOKER: the policies above apply.
-- ---------------------------------------------------------------------------------------------

-- Names and ids of all users (and nothing else of `profiles`, e.g. not the role).
create or replace function public.list_users() returns table (id uuid, name text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_profile_holder() then
    raise exception 'forbidden: not a registered user' using errcode = 'BB403';
  end if;
  return query select p.id, p.name from public.profiles p order by p.created_at, p.name;
end $$;

-- Creates a receipt with its lines and file rows in one transaction. `payload` uses snake_case keys:
--   id? (uuid chosen by the client; the file paths contain it), supplier, invoice_date, invoice_no,
--   property_id, payer_id, payment_date, payment_method, note, status,
--   lines: [{net_cents, tax_rate, tax_cents, gross_cents, category_id, label}]
--     (category_id may be null or '' on a draft only),
--   files: [{path, mime, name}]
-- Repeating a client_key returns the receipt created the first time and changes nothing.
-- Returns the receipt id.
create or replace function public.create_receipt(payload jsonb, client_key uuid) returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  rec public.receipts;
  existing uuid;
  rid uuid;
  st text;
  ln jsonb;
  fl jsonb;
  n integer;
  cname text;
begin
  if not public.is_profile_holder() then
    raise exception 'forbidden: not a registered user' using errcode = 'BB403';
  end if;
  if client_key is null or payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'invalid: payload and client_key are required' using errcode = 'BB422';
  end if;

  select r.id into existing from public.receipts r where r.client_key = create_receipt.client_key;
  if existing is not null then
    return existing;
  end if;

  rec := jsonb_populate_record(null::public.receipts, payload);
  st := coalesce(rec.status, 'unchecked');
  if st not in ('draft', 'unchecked') then
    raise exception 'invalid: new receipts are draft or unchecked' using errcode = 'BB422';
  end if;
  if jsonb_typeof(coalesce(payload -> 'lines', '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(payload -> 'files', '[]'::jsonb)) <> 'array' then
    raise exception 'invalid: lines and files must be lists' using errcode = 'BB422';
  end if;
  if st <> 'draft' and (
       rec.property_id is null or rec.payer_id is null or rec.invoice_date is null or rec.payment_date is null
       or jsonb_array_length(coalesce(payload -> 'lines', '[]'::jsonb)) = 0) then
    raise exception 'invalid: property, payer, invoice date, payment date and at least one line are required'
      using errcode = 'BB422';
  end if;
  if st <> 'draft' and exists (
       select 1 from jsonb_array_elements(coalesce(payload -> 'lines', '[]'::jsonb)) x
       where coalesce(x.value ->> 'category_id', '') = '') then
    raise exception 'invalid: every line needs a category' using errcode = 'BB422';
  end if;

  rid := coalesce(rec.id, gen_random_uuid());
  begin
    insert into public.receipts (id, client_key, supplier, invoice_date, invoice_no, property_id,
      payer_id, payment_date, payment_method, note, status)
    values (rid, create_receipt.client_key, coalesce(rec.supplier, ''), rec.invoice_date,
      coalesce(rec.invoice_no, ''), rec.property_id, rec.payer_id, rec.payment_date,
      coalesce(rec.payment_method, ''), coalesce(rec.note, ''), st);
  exception when unique_violation then
    get stacked diagnostics cname = constraint_name;
    if cname = 'receipts_client_key_key' then
      -- Two requests with the same key at once: the other one won; hand out its receipt.
      select r.id into existing from public.receipts r where r.client_key = create_receipt.client_key;
      if existing is not null then
        return existing;
      end if;
    elsif cname = 'receipts_pkey' then
      raise exception 'invalid: receipt id already in use' using errcode = 'BB422';
    end if;
    raise;
  end;

  n := 0;
  for ln in select value from jsonb_array_elements(coalesce(payload -> 'lines', '[]'::jsonb)) loop
    n := n + 1;
    insert into public.receipt_lines (receipt_id, pos, net_cents, tax_rate, tax_cents, gross_cents, category_id, label)
    values (rid, n, (ln ->> 'net_cents')::bigint, (ln ->> 'tax_rate')::numeric,
      (ln ->> 'tax_cents')::bigint, (ln ->> 'gross_cents')::bigint, nullif(ln ->> 'category_id', '')::uuid,
      coalesce(ln ->> 'label', ''));
  end loop;

  n := 0;
  for fl in select value from jsonb_array_elements(coalesce(payload -> 'files', '[]'::jsonb)) loop
    n := n + 1;
    insert into public.receipt_files (receipt_id, pos, path, mime, name)
    values (rid, n, fl ->> 'path', coalesce(fl ->> 'mime', ''), coalesce(fl ->> 'name', ''));
  end loop;

  return rid;
end $$;

-- Replaces the fields and the lines of a receipt atomically. Validated against the EFFECTIVE
-- status: a checked receipt stays checked and must stay valid. Returns the receipt id.
create or replace function public.update_receipt(id uuid, payload jsonb) returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  cur public.receipts;
  rec public.receipts;
  requested text;
  effective text;
  ln jsonb;
  n integer := 0;
begin
  if not public.is_profile_holder() then
    raise exception 'forbidden: not a registered user' using errcode = 'BB403';
  end if;
  select r.* into cur from public.receipts r where r.id = update_receipt.id;
  if not found or cur.deleted_at is not null then
    raise exception 'not_found: no such receipt' using errcode = 'BB404';
  end if;
  if not (public.is_admin() or (cur.created_by = auth.uid() and cur.status <> 'checked')) then
    raise exception 'forbidden: this receipt cannot be changed by you' using errcode = 'BB403';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object'
     or jsonb_typeof(coalesce(payload -> 'lines', '[]'::jsonb)) <> 'array' then
    raise exception 'invalid: payload' using errcode = 'BB422';
  end if;

  rec := jsonb_populate_record(null::public.receipts, payload);
  requested := coalesce(rec.status, 'unchecked');
  -- 'checked' only stays checked (set_checked changes it); 'draft' only stays a draft.
  if requested not in ('draft', 'unchecked', 'checked')
     or (requested = 'checked' and cur.status <> 'checked')
     or (requested = 'draft' and cur.status <> 'draft') then
    raise exception 'invalid: status' using errcode = 'BB422';
  end if;
  effective := case when cur.status = 'checked' then 'checked' else requested end;
  if effective <> 'draft' and (
       rec.property_id is null or rec.payer_id is null or rec.invoice_date is null or rec.payment_date is null
       or jsonb_array_length(coalesce(payload -> 'lines', '[]'::jsonb)) = 0) then
    raise exception 'invalid: property, payer, invoice date, payment date and at least one line are required'
      using errcode = 'BB422';
  end if;
  if effective <> 'draft' and exists (
       select 1 from jsonb_array_elements(coalesce(payload -> 'lines', '[]'::jsonb)) x
       where coalesce(x.value ->> 'category_id', '') = '') then
    raise exception 'invalid: every line needs a category' using errcode = 'BB422';
  end if;

  update public.receipts r set
    supplier = coalesce(rec.supplier, ''), invoice_date = rec.invoice_date,
    invoice_no = coalesce(rec.invoice_no, ''), property_id = rec.property_id, payer_id = rec.payer_id,
    payment_date = rec.payment_date, payment_method = coalesce(rec.payment_method, ''),
    note = coalesce(rec.note, ''), status = effective
  where r.id = update_receipt.id;
  if not found then
    raise exception 'forbidden: this receipt cannot be changed by you' using errcode = 'BB403';
  end if;

  delete from public.receipt_lines l where l.receipt_id = update_receipt.id;
  for ln in select value from jsonb_array_elements(coalesce(payload -> 'lines', '[]'::jsonb)) loop
    n := n + 1;
    insert into public.receipt_lines (receipt_id, pos, net_cents, tax_rate, tax_cents, gross_cents, category_id, label)
    values (update_receipt.id, n, (ln ->> 'net_cents')::bigint, (ln ->> 'tax_rate')::numeric,
      (ln ->> 'tax_cents')::bigint, (ln ->> 'gross_cents')::bigint, nullif(ln ->> 'category_id', '')::uuid,
      coalesce(ln ->> 'label', ''));
  end loop;

  return update_receipt.id;
end $$;

-- Admin only. A draft cannot be checked.
create or replace function public.set_checked(id uuid, checked boolean) returns uuid
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  cur public.receipts;
begin
  if not public.is_admin() then
    raise exception 'forbidden: only an admin checks receipts' using errcode = 'BB403';
  end if;
  select r.* into cur from public.receipts r where r.id = set_checked.id;
  if not found or cur.deleted_at is not null then
    raise exception 'not_found: no such receipt' using errcode = 'BB404';
  end if;
  if cur.status = 'draft' or checked is null then
    raise exception 'invalid: a draft cannot be checked' using errcode = 'BB422';
  end if;
  update public.receipts r set status = case when set_checked.checked then 'checked' else 'unchecked' end
  where r.id = set_checked.id;
  return set_checked.id;
end $$;

-- Soft delete: admin, or the creator while the receipt is not checked.
create or replace function public.delete_receipt(id uuid) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  cur public.receipts;
begin
  if not public.is_profile_holder() then
    raise exception 'forbidden: not a registered user' using errcode = 'BB403';
  end if;
  select r.* into cur from public.receipts r where r.id = delete_receipt.id;
  if not found or cur.deleted_at is not null then
    raise exception 'not_found: no such receipt' using errcode = 'BB404';
  end if;
  if not (public.is_admin() or (cur.created_by = auth.uid() and cur.status <> 'checked')) then
    raise exception 'forbidden: this receipt cannot be deleted by you' using errcode = 'BB403';
  end if;
  update public.receipts r set deleted_at = now() where r.id = delete_receipt.id;
  if not found then
    raise exception 'forbidden: this receipt cannot be deleted by you' using errcode = 'BB403';
  end if;
end $$;

-- Replaces the list of tax rates. Admin only.
create or replace function public.save_tax_rates(rates numeric[]) returns void
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden: only an admin changes tax rates' using errcode = 'BB403';
  end if;
  if rates is null or array_position(rates, null) is not null then
    raise exception 'invalid: tax rates' using errcode = 'BB422';
  end if;
  delete from public.tax_rates t where t.rate <> all (rates);
  insert into public.tax_rates (rate) select distinct x from unnest(rates) as x on conflict do nothing;
end $$;

-- Deletes a document row (admin only) and returns the storage path so the app can remove the file.
create or replace function public.delete_doc(id uuid) returns text
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  p text;
begin
  if not public.is_admin() then
    raise exception 'forbidden: only an admin deletes documents' using errcode = 'BB403';
  end if;
  delete from public.documents d where d.id = delete_doc.id returning d.file_path into p;
  if not found then
    raise exception 'not_found: no such document' using errcode = 'BB404';
  end if;
  return p;
end $$;

revoke all on function public.list_users(), public.create_receipt(jsonb, uuid),
  public.update_receipt(uuid, jsonb), public.set_checked(uuid, boolean), public.delete_receipt(uuid),
  public.save_tax_rates(numeric[]), public.delete_doc(uuid) from public, anon;
grant execute on function public.list_users(), public.create_receipt(jsonb, uuid),
  public.update_receipt(uuid, jsonb), public.set_checked(uuid, boolean), public.delete_receipt(uuid),
  public.save_tax_rates(numeric[]), public.delete_doc(uuid) to authenticated;

-- The trigger and helper functions of 0001 are not callable by the app's roles.
revoke all on function public.receipt_audit_fields(public.receipts), public.receipt_lines_json(uuid),
  public.receipts_before_update(), public.receipts_audit(), public.receipt_lines_capture(),
  public.receipt_lines_audit_flush(), public.receipts_require_lines() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Storage: private bucket `files`
--   receipts/<receipt_id>/<n>.<ext>      documents/<doc_id>.<ext>
-- Read and upload: signed-in profile holders. No update. Delete: admin; and the uploader may
-- remove a file that no receipt or document references yet (clean-up after a failed save).
-- ---------------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public) values ('files', 'files', false)
on conflict (id) do update set public = false;

drop policy if exists files_select on storage.objects;
create policy files_select on storage.objects for select to authenticated
  using (bucket_id = 'files' and public.is_profile_holder());

drop policy if exists files_insert on storage.objects;
create policy files_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'files' and public.is_profile_holder()
    and (name like 'receipts/%' or name like 'documents/%')
  );

-- (no update policy: stored files never change)

drop policy if exists files_delete on storage.objects;
create policy files_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'files' and public.is_profile_holder()
    and (
      public.is_admin()
      or (
        owner_id = auth.uid()::text
        and not exists (select 1 from public.receipt_files f where f.path = storage.objects.name)
        and not exists (select 1 from public.documents d where d.file_path = storage.objects.name)
      )
    )
  );
