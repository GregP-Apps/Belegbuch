-- Local test only: makes the stub's auth.users / auth.identities look more like Supabase's
-- (password hashes, a generated column, identities), so the dump/restore code meets realistic columns.
alter table auth.users
  add column if not exists encrypted_password text,
  add column if not exists email_confirmed_at timestamptz,
  add column if not exists raw_user_meta_data jsonb default '{}'::jsonb,
  add column if not exists created_at timestamptz default now();
alter table auth.users add column if not exists confirmed_at timestamptz generated always as (email_confirmed_at) stored;
create table if not exists auth.identities (
  provider_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  identity_data jsonb not null,
  provider text not null,
  email text generated always as (lower(identity_data ->> 'email')) stored,
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  unique (provider_id, provider)
);
