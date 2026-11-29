-- Minimal stand-ins for the parts of Supabase that the migrations touch. LOCAL TESTING ONLY:
-- never run this in a real Supabase project (it would clash with the real auth/storage schemas).
-- It mimics: the three API roles, the default privileges Supabase gives them, auth.users,
-- auth.uid() (reads the JWT claims PostgREST sets per request), storage.buckets / storage.objects.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (id uuid primary key, email text unique);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Supabase gives its API roles broad default privileges on everything in `public`;
-- the migrations must narrow them down.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema storage;
create table storage.buckets (
  id text primary key,
  name text not null unique,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  owner_id text,
  metadata jsonb,
  created_at timestamptz default now(),
  unique (bucket_id, name)
);
-- The storage API records who uploaded an object.
create function storage.set_owner() returns trigger language plpgsql as $$
begin
  new.owner := auth.uid();
  new.owner_id := auth.uid()::text;
  return new;
end $$;
create trigger objects_set_owner before insert on storage.objects
  for each row execute function storage.set_owner();
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
