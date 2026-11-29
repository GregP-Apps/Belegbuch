-- Users as the setup guide creates them (auth users first, then profile rows), plus one
-- signed-in stranger without a profile row.
insert into auth.users (id, email) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'anna@example.test'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'bernd@example.test'),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'viktor@example.test'),
  ('aaaaaaaa-0000-4000-8000-000000000004', 'stranger@example.test');
insert into public.profiles (id, name, role, lang) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'Anna', 'admin', 'de'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'Bernd', 'admin', 'de'),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'Viktor', 'member', 'ru');
