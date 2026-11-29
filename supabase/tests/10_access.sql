-- Seed, deny-by-default, profiles, master data, list_users.
\set anna '''aaaaaaaa-0000-4000-8000-000000000001'''
\set viktor '''aaaaaaaa-0000-4000-8000-000000000003'''

\warn -- seed data (as the SQL editor / owner)
select t.login_owner();
select t.check((select count(*) from public.payers) = 3, 'seed: 3 payers (and still 3 after running 0003 twice)');
select t.check((select string_agg(name, ',' order by ord) from public.payers) = 'Viktor,Anna,Bernd', 'seed: payer order Viktor, Anna, Bernd');
select t.check((select count(*) from public.properties) = 2, 'seed: 2 properties');
select t.check((select string_agg(rate::text, ',' order by rate desc) from public.tax_rates) = '20.00,13.00,10.00,0.00', 'seed: tax rates 20, 13, 10, 0');
select t.check((select count(*) from public.categories) = 10, 'seed: 10 categories');
select t.check((select name_ru from public.categories where sort = 10) = 'Прочее', 'seed: category 10 has its Russian name');
select t.check((select count(*) from public.profiles) = 3, 'seed creates no user accounts beyond the three profiles of the setup');
select t.check((select count(*) from storage.buckets where id = 'files' and not public) = 1, 'storage: bucket files exists and is private');

\warn -- not signed in (role anon): nothing at all
select t.login(null);
select t.expect_err('select * from public.receipts', '42501', 'anon cannot read receipts');
select t.expect_err('select * from public.profiles', '42501', 'anon cannot read profiles');
select t.expect_err('select * from public.payers', '42501', 'anon cannot read payers');
select t.expect_err('select * from public.audit_log', '42501', 'anon cannot read audit_log');
select t.expect_err('select * from public.list_users()', '42501', 'anon cannot call list_users');
select t.expect_err($$select public.create_receipt(t.payload(), gen_random_uuid())$$, '42501', 'anon cannot call create_receipt');
select t.check((select count(*) from storage.objects) = 0, 'anon: storage objects show nothing');

\warn -- signed in but without a profiles row (stranger)
select t.login(t.user_stranger());
select t.check((select count(*) from public.payers) = 0, 'stranger sees no payers');
select t.check((select count(*) from public.categories) = 0, 'stranger sees no categories');
select t.check((select count(*) from public.profiles) = 0, 'stranger sees no profiles');
select t.expect_err('select * from public.list_users()', 'BB403', 'stranger: list_users is forbidden');
select t.expect_err($$select public.create_receipt(t.payload(), gen_random_uuid())$$, 'BB403', 'stranger: create_receipt is forbidden');
select t.expect_err($$insert into public.payers (name) values ('X')$$, '42501', 'stranger cannot write payers');
select t.expect_err($$insert into public.receipts (client_key, status) values (gen_random_uuid(), 'draft')$$, '42501', 'stranger cannot insert receipts directly');

\warn -- profiles
select t.login(t.user_viktor());
select t.check((select count(*) from public.profiles) = 1, 'member sees only his own profile row');
select t.check((select role from public.profiles) = 'member', 'member reads his own role');
select t.expect_err($$update public.profiles set role = 'admin' where id = auth.uid()$$, '42501', 'member cannot make himself admin');
select t.expect_err($$update public.profiles set name = 'Boss' where id = auth.uid()$$, '42501', 'member cannot change his name (only lang)');
select t.check(t.rows_touched($$update public.profiles set lang = 'de' where id = auth.uid()$$) = 1, 'member changes his own lang');
select t.check((select lang from public.profiles) = 'de', 'lang is now de');
select t.check(t.rows_touched($$update public.profiles set lang = 'ru' where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$) = 0, 'member cannot change another profile');
select t.expect_err($$update public.profiles set lang = 'fr' where id = auth.uid()$$, '23514', 'lang must be de or ru');
select t.expect_err($$insert into public.profiles (id, name, role) values (auth.uid(), 'Viktor2', 'admin')$$, '42501', 'member cannot insert profiles');
select t.expect_err($$delete from public.profiles$$, '42501', 'member cannot delete profiles');
select t.rows_touched($$update public.profiles set lang = 'ru' where id = auth.uid()$$);

select t.login(t.user_anna());
select t.check((select count(*) from public.profiles) = 1, 'admin also sees only her own profile row');
select t.expect_err($$update public.profiles set role = 'member' where id = auth.uid()$$, '42501', 'admin cannot change role through the API either');

\warn -- list_users: id and name of everybody, nothing else
select t.login(t.user_viktor());
select t.check((select count(*) from public.list_users()) = 3, 'member: list_users returns all three users');
select t.check((select string_agg(name, ',' order by name) from public.list_users()) = 'Anna,Bernd,Viktor', 'member: list_users names');
select t.check((select count(*) from information_schema.routines r join information_schema.parameters p on p.specific_name = r.specific_name where r.routine_name = 'list_users' and p.parameter_mode = 'OUT') = 2, 'list_users has exactly two output columns (id, name)');

\warn -- master data: everybody reads, only admin writes
select t.login(t.user_viktor());
select t.check((select count(*) from public.payers) = 3 and (select count(*) from public.properties) = 2
  and (select count(*) from public.categories) = 10 and (select count(*) from public.tax_rates) = 4, 'member reads all master data');
select t.expect_err($$insert into public.payers (name) values ('X')$$, '42501', 'member cannot insert payer');
select t.expect_err($$insert into public.payers (id, name) values ('a1000000-0000-4000-8000-000000000001', 'Hacked') on conflict (id) do update set name = excluded.name$$, '42501', 'member cannot upsert payer');
select t.check(t.rows_touched($$update public.payers set name = 'Hacked'$$) = 0, 'member cannot update payers (no row visible to update)');
select t.expect_err($$insert into public.properties (name) values ('X')$$, '42501', 'member cannot insert property');
select t.expect_err($$insert into public.categories (name_de, name_ru, sort) values ('a', 'б', 99)$$, '42501', 'member cannot insert category');
select t.expect_err($$select public.save_tax_rates(array[20])$$, 'BB403', 'member cannot save tax rates');
select t.check(t.rows_touched($$delete from public.tax_rates$$) = 0, 'member cannot delete tax rates directly (no row visible to delete)');
select t.check((select count(*) from public.payers where name = 'Hacked') = 0 and (select count(*) from public.tax_rates) = 4, 'nothing changed');

select t.login(t.user_anna());
select t.check((select count(*) from public.payers) = 3, 'admin reads payers');
select t.check(t.rows_touched($$insert into public.payers (name) values ('Neu')$$) = 1, 'admin inserts a payer');
select t.check(t.rows_touched($$update public.payers set active = false where name = 'Neu'$$) = 1, 'admin updates a payer');
select t.check(t.rows_touched($$insert into public.payers (id, name) select id, 'Neu2' from public.payers where name = 'Neu' on conflict (id) do update set name = excluded.name$$) = 1, 'admin upserts a payer (the statement PostgREST sends)');
select t.expect_err($$delete from public.payers where name = 'Neu2'$$, '42501', 'nobody deletes payers');
select t.expect_err($$insert into public.categories (name_de, name_ru, sort) values (' ', 'б', 99)$$, '23514', 'category needs a German name');
select t.expect_err($$insert into public.categories (name_de, name_ru, sort) values ('a', ' ', 99)$$, '23514', 'category needs a Russian name');
select t.check(t.rows_touched($$insert into public.categories (name_de, name_ru, sort) values ('Neu', 'Новое', 11)$$) = 1, 'admin inserts a category');
select public.save_tax_rates(array[20, 10]);
select t.check((select string_agg(rate::text, ',' order by rate desc) from public.tax_rates) = '20.00,10.00', 'admin replaces the tax rates');
select public.save_tax_rates(array[20, 13, 10, 0]);
select t.check((select count(*) from public.tax_rates) = 4, 'admin restores the tax rates');
select t.expect_err($$select public.save_tax_rates(array[120])$$, '23514', 'tax rate above 100 is invalid');

\warn -- the SQL editor can still maintain everything
select t.login_owner();
delete from public.payers where name in ('Neu', 'Neu2');
delete from public.categories where sort = 11;
select t.check((select count(*) from public.payers) = 3 and (select count(*) from public.categories) = 10, 'clean-up of the test rows');
