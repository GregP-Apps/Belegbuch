-- Test helpers (schema t). Every check records a row in t.results and prints "ok - ..." / "FAIL - ...".
create schema t;
grant usage on schema t to public;
create table t.results (n serial primary key, ok boolean not null, label text not null);

create function t.check(cond boolean, label text) returns void
language plpgsql security definer as $$
begin
  insert into t.results (ok, label) values (coalesce(cond, false), label);
  raise notice '% - %', case when coalesce(cond, false) then 'ok  ' else 'FAIL' end, label;
end $$;

-- Switch the session to a user the way PostgREST does: a role plus the JWT subject.
-- t.login(null) = not signed in (anon); t.login_owner() = the SQL editor (postgres).
create function t.login(uid uuid) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false);
  if uid is null then set role anon; else set role authenticated; end if;
end $$;
create function t.login_owner() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claim.sub', '', false);
end $$;

-- Runs one statement (as the current role); 'OK' or the SQLSTATE it failed with.
create function t.try(q text) returns text language plpgsql as $$
begin
  execute q;
  return 'OK';
exception when others then
  return sqlstate;
end $$;

create function t.expect_err(q text, code text, label text) returns void language plpgsql as $$
declare got text := t.try(q);
begin
  perform t.check(got = code, label || ' [expected ' || code || ', got ' || got || ']');
end $$;

-- Number of rows an INSERT/UPDATE/DELETE statement touched (0 when row level security hides rows).
create function t.rows_touched(q text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

create function t.user_anna() returns uuid language sql immutable as $$ select 'aaaaaaaa-0000-4000-8000-000000000001'::uuid $$;
create function t.user_bernd() returns uuid language sql immutable as $$ select 'aaaaaaaa-0000-4000-8000-000000000002'::uuid $$;
create function t.user_viktor() returns uuid language sql immutable as $$ select 'aaaaaaaa-0000-4000-8000-000000000003'::uuid $$;
create function t.user_stranger() returns uuid language sql immutable as $$ select 'aaaaaaaa-0000-4000-8000-000000000004'::uuid $$;

-- A valid receipt payload using the seed ids; `over` replaces keys.
create function t.payload(over jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'supplier', 'A', 'invoice_date', '2026-03-01', 'invoice_no', 'R-1',
    'property_id', 'b1000000-0000-4000-8000-000000000001',
    'payer_id', 'a1000000-0000-4000-8000-000000000001',
    'payment_date', '2026-03-02', 'payment_method', 'card', 'note', '', 'status', 'unchecked',
    'lines', jsonb_build_array(jsonb_build_object(
      'net_cents', 10000, 'tax_rate', 20, 'tax_cents', 2000, 'gross_cents', 12000,
      'category_id', 'c1000000-0000-4000-8000-000000000001')),
    'files', '[]'::jsonb
  ) || over
$$;
create function t.line(category text, cents int default 1) returns jsonb language sql immutable as $$
  select jsonb_build_object('net_cents', cents, 'tax_rate', 0, 'tax_cents', 0, 'gross_cents', cents,
    'category_id', category)
$$;
