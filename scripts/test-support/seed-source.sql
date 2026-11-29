-- Local test only: users as the setup guide creates them, then receipts through the app's own
-- functions (so triggers, audit log and sequences behave as in production), plus one document.
insert into auth.users (id, email, encrypted_password, email_confirmed_at) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'anna@example.test', '$2a$10$' || md5('anna'), now()),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'bernd@example.test', '$2a$10$' || md5('bernd'), now()),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'viktor@example.test', '$2a$10$' || md5('viktor'), now());
insert into auth.identities (provider_id, user_id, identity_data, provider)
  select id::text, id, jsonb_build_object('sub', id::text, 'email', email), 'email' from auth.users;
insert into public.profiles (id, name, role, lang) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'Anna', 'admin', 'de'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'Bernd', 'admin', 'de'),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'Viktor', 'member', 'ru');

-- fixed ids so the shell can create matching files
\set r1 '11111111-1111-4111-8111-111111111111'
\set r2 '22222222-2222-4222-8222-222222222222'
\set r3 '33333333-3333-4333-8333-333333333333'
\set r4 '44444444-4444-4444-8444-444444444444'
\set doc1 '55555555-5555-4555-8555-555555555555'

set role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000003', false);  -- Viktor
select public.create_receipt(jsonb_build_object(
  'id', :'r1'::uuid, 'supplier', 'Ремонт ООО «Дом»', 'invoice_date', '2026-03-01', 'invoice_no', 'Р-1',
  'property_id', 'b1000000-0000-4000-8000-000000000001', 'payer_id', 'a1000000-0000-4000-8000-000000000001',
  'payment_date', '2026-03-02', 'payment_method', 'card', 'note', 'Zeile mit "Anführungszeichen" und Tab	und \ Backslash', 'status', 'unchecked',
  'lines', jsonb_build_array(jsonb_build_object('net_cents', 10000, 'tax_rate', 20, 'tax_cents', 2000, 'gross_cents', 12000,
    'category_id', 'c1000000-0000-4000-8000-000000000001')),
  'files', jsonb_build_array(
    jsonb_build_object('path', 'receipts/' || :'r1' || '/1.jpg', 'mime', 'image/jpeg', 'name', 'foto.jpg'),
    jsonb_build_object('path', 'receipts/' || :'r1' || '/2.pdf', 'mime', 'application/pdf', 'name', 'scan.pdf'))),
  '9c9c9c9c-0000-4000-8000-000000000001');
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000001', false);  -- Anna
select public.create_receipt(jsonb_build_object(
  'id', :'r2'::uuid, 'supplier', 'Baumarkt Müller', 'invoice_date', '2026-04-10', 'invoice_no', 'M-77',
  'property_id', 'b1000000-0000-4000-8000-000000000002', 'payer_id', 'a1000000-0000-4000-8000-000000000002',
  'payment_date', '2026-04-11', 'payment_method', 'cash', 'note', '', 'status', 'unchecked',
  'lines', jsonb_build_array(
    jsonb_build_object('net_cents', 5000, 'tax_rate', 20, 'tax_cents', 1000, 'gross_cents', 6000, 'category_id', 'c1000000-0000-4000-8000-000000000004'),
    jsonb_build_object('net_cents', 1000, 'tax_rate', 10, 'tax_cents', 100, 'gross_cents', 1100, 'category_id', 'c1000000-0000-4000-8000-000000000005')),
  'files', jsonb_build_array(jsonb_build_object('path', 'receipts/' || :'r2' || '/1.jpg', 'mime', 'image/jpeg', 'name', 'bon.jpg'))),
  '9c9c9c9c-0000-4000-8000-000000000002');
select public.create_receipt(jsonb_build_object(
  'id', :'r3'::uuid, 'supplier', 'Stadtwerke', 'invoice_date', '2026-05-01', 'invoice_no', 'S-1',
  'property_id', 'b1000000-0000-4000-8000-000000000001', 'payer_id', 'a1000000-0000-4000-8000-000000000003',
  'payment_date', '2026-05-03', 'payment_method', 'transfer', 'note', '', 'status', 'unchecked',
  'lines', jsonb_build_array(jsonb_build_object('net_cents', 8000, 'tax_rate', 0, 'tax_cents', 0, 'gross_cents', 8000, 'category_id', 'c1000000-0000-4000-8000-000000000008')),
  'files', jsonb_build_array(jsonb_build_object('path', 'receipts/' || :'r3' || '/1.pdf', 'mime', 'application/pdf', 'name', 'rechnung.pdf'))),
  '9c9c9c9c-0000-4000-8000-000000000003');
select public.create_receipt(jsonb_build_object(
  'id', :'r4'::uuid, 'supplier', 'Wird gelöscht', 'invoice_date', '2026-06-01', 'invoice_no', 'X',
  'property_id', 'b1000000-0000-4000-8000-000000000001', 'payer_id', 'a1000000-0000-4000-8000-000000000001',
  'payment_date', '2026-06-01', 'payment_method', 'card', 'note', '', 'status', 'unchecked',
  'lines', jsonb_build_array(jsonb_build_object('net_cents', 100, 'tax_rate', 0, 'tax_cents', 0, 'gross_cents', 100, 'category_id', 'c1000000-0000-4000-8000-000000000010')),
  'files', '[]'::jsonb), '9c9c9c9c-0000-4000-8000-000000000004');
select public.set_checked(:'r2'::uuid, true);
select public.delete_receipt(:'r4'::uuid);
reset role;
insert into public.documents (id, property_id, title, kind, file_path, file_mime, file_name, created_by)
  values (:'doc1'::uuid, 'b1000000-0000-4000-8000-000000000001', 'Mietvertrag', 'lease', 'documents/' || :'doc1' || '.pdf',
          'application/pdf', 'mietvertrag.pdf', 'aaaaaaaa-0000-4000-8000-000000000001');
