-- Receipts: create / update / check / delete rules, atomicity, audit trail.
-- Each function call below is its own transaction (psql autocommit), like one request through
-- PostgREST, so the triggers that fire at COMMIT (lines audit, "needs a line") run as in production.
\set cat1 'c1000000-0000-4000-8000-000000000001'
\set cat2 'c1000000-0000-4000-8000-000000000002'
\set anna 'aaaaaaaa-0000-4000-8000-000000000001'
\set viktor 'aaaaaaaa-0000-4000-8000-000000000003'

select gen_random_uuid() as r1, gen_random_uuid() as k1, gen_random_uuid() as r2, gen_random_uuid() as k2,
       gen_random_uuid() as r3, gen_random_uuid() as k3, gen_random_uuid() as r4, gen_random_uuid() as k4 \gset

\warn -- create (Viktor, member)
select t.login(t.user_viktor());
select public.create_receipt(t.payload(jsonb_build_object('id', :'r1'::uuid, 'files', jsonb_build_array(
  jsonb_build_object('path', 'receipts/' || :'r1' || '/1.jpg', 'mime', 'image/jpeg', 'name', 'a.jpg'),
  jsonb_build_object('path', 'receipts/' || :'r1' || '/2.pdf', 'mime', 'application/pdf', 'name', 'b.pdf')))),
  :'k1') as created1 \gset
select t.check(:'created1' = :'r1', 'create_receipt returns the receipt id');
select t.check((select seq_no from public.receipts where id = :'r1') >= 1, 'seq_no is assigned from the sequence');
select t.check((select created_by = :'viktor'::uuid and updated_by = :'viktor'::uuid and status = 'unchecked' from public.receipts where id = :'r1'), 'created_by / updated_by default to the caller');
select t.check((select count(*) from public.receipt_lines where receipt_id = :'r1') = 1, 'the line was stored');
select t.check((select count(*) from public.receipt_files where receipt_id = :'r1') = 2, 'the two file rows were stored');
select t.check((select array_agg(action) from public.audit_log where receipt_id = :'r1') = array['create'], 'audit: exactly one "create" entry (no lines entry on create)');
select t.check((select user_id = :'viktor'::uuid and changes = '{}'::jsonb from public.audit_log where receipt_id = :'r1'), 'audit: create entry has the user and no changes');

\warn -- idempotent by client_key
select public.create_receipt(t.payload('{"supplier":"other"}'), :'k1') as again \gset
select t.check(:'again' = :'r1', 'same client_key returns the first receipt');
select t.check((select count(*) from public.receipts where client_key = :'k1') = 1, 'same client_key: still one receipt');
select t.check((select supplier from public.receipts where id = :'r1') = 'A', 'same client_key: the second payload was ignored');
select t.check((select count(*) from public.receipt_files where receipt_id = :'r1') = 2, 'same client_key: no second set of file rows');
select t.check((select count(*) from public.audit_log where receipt_id = :'r1') = 1, 'same client_key: no second audit entry');

\warn -- validation and atomicity of create
select t.expect_err($$select public.create_receipt(t.payload('{"lines":[]}'), gen_random_uuid())$$, 'BB422', 'non-draft without lines is invalid');
select t.expect_err($$select public.create_receipt(t.payload('{"property_id":null}'), gen_random_uuid())$$, 'BB422', 'non-draft without property is invalid');
select t.expect_err($$select public.create_receipt(t.payload('{"payer_id":null}'), gen_random_uuid())$$, 'BB422', 'non-draft without payer is invalid');
select t.expect_err($$select public.create_receipt(t.payload('{"invoice_date":null}'), gen_random_uuid())$$, 'BB422', 'non-draft without invoice date is invalid');
select t.expect_err($$select public.create_receipt(t.payload('{"payment_date":null}'), gen_random_uuid())$$, 'BB422', 'non-draft without payment date is invalid');
select t.expect_err($$select public.create_receipt(t.payload('{"status":"checked"}'), gen_random_uuid())$$, 'BB422', 'a receipt cannot be created as checked');
select t.expect_err($$select public.create_receipt(t.payload('{"status":"nonsense"}'), gen_random_uuid())$$, 'BB422', 'unknown status is invalid');
select t.expect_err($$select public.create_receipt('[]'::jsonb, gen_random_uuid())$$, 'BB422', 'payload must be an object');
select t.expect_err($$select public.create_receipt(t.payload('{"invoice_date":"31.02.2026"}'), gen_random_uuid())$$, '22008', 'an impossible date fails (the app maps 22xxx to invalid)');
select t.expect_err($$select public.create_receipt(t.payload('{"lines":[{"net_cents":"x","category_id":"c1000000-0000-4000-8000-000000000001"}]}'), gen_random_uuid())$$, '22P02', 'a non-numeric amount fails');
select t.expect_err($$select public.create_receipt(t.payload('{"lines":[{"net_cents":1.5,"tax_rate":0,"tax_cents":0,"gross_cents":1,"category_id":"c1000000-0000-4000-8000-000000000001"}]}'), gen_random_uuid())$$, '22P02', 'a fractional amount of cents fails');
select gen_random_uuid() as kbad \gset
select t.expect_err(format($f$select public.create_receipt(t.payload('{"lines":[{"net_cents":1,"tax_rate":0,"tax_cents":0,"gross_cents":1,"category_id":"%s"}]}'), %L)$f$, gen_random_uuid(), :'kbad'), '23503', 'an unknown category fails');
select t.check((select count(*) from public.receipts where client_key = :'kbad') = 0, 'failed create (unknown category): no receipt row remains');
select t.check((select count(*) from public.receipt_lines where receipt_id not in (select id from public.receipts)) = 0, 'failed create: no orphan lines');
select gen_random_uuid() as kbad2, gen_random_uuid() as rbad2 \gset
select t.expect_err(format($f$select public.create_receipt(t.payload(jsonb_build_object('id', %L::uuid, 'files', jsonb_build_array(jsonb_build_object('path', 'receipts/other/1.jpg')))), %L)$f$, :'rbad2', :'kbad2'), '23514', 'a file path of another receipt is refused');
select t.check((select count(*) from public.receipts where client_key = :'kbad2') = 0 and (select count(*) from public.audit_log where receipt_id = :'rbad2') = 0, 'failed create (bad file path): no receipt and no audit row remain');
select t.check(public.create_receipt(t.payload('{"status":"draft","property_id":null,"payer_id":null,"invoice_date":null,"payment_date":null,"lines":[]}'), gen_random_uuid()) is not null, 'a draft may be incomplete');

\warn -- a receipt that is not a draft must keep at least one line (checked at commit)
select t.expect_err($$delete from public.receipt_lines where receipt_id = '$$ || :'r1' || $$'; set constraints all immediate$$, 'BB422', 'direct delete of the last line of a non-draft receipt is refused');
select t.check((select count(*) from public.receipt_lines where receipt_id = :'r1') = 1, 'the line is still there');
select t.expect_err($$insert into public.receipts (client_key, property_id, payer_id, invoice_date, payment_date, status) values (gen_random_uuid(), 'b1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '2026-01-01', '2026-01-02', 'unchecked'); set constraints all immediate$$, 'BB422', 'direct insert of a non-draft receipt without lines is refused');
select t.expect_err($$insert into public.receipts (client_key, property_id, payer_id, invoice_date, status) values (gen_random_uuid(), 'b1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '2026-01-01', 'unchecked')$$, '23514', 'direct insert of a non-draft receipt without payment date is refused');
select t.expect_err($$insert into public.receipts (client_key, status) values (gen_random_uuid(), 'unchecked')$$, '23514', 'direct insert of a non-draft receipt without property/payer/date is refused');

\warn -- a draft may hold recognised lines without a category; a non-draft may not
select gen_random_uuid() as dc \gset
select public.create_receipt(t.payload(jsonb_build_object('status', 'draft', 'property_id', null, 'payer_id', null,
  'lines', jsonb_build_array(t.line('', 28640)))), :'dc') as dcr \gset
select t.check((select count(*) = 1 and bool_and(category_id is null) from public.receipt_lines where receipt_id = :'dcr'), 'draft with an uncategorised line (category_id "") is stored with category null');
select t.login_owner();
select t.check(public.receipt_lines_json(:'dcr') = '[{"netCents":28640,"taxRate":0,"taxCents":0,"grossCents":28640,"categoryId":""}]'::jsonb, 'receipt_lines_json shows a missing category as ""');
select t.login(t.user_viktor());
select t.check(t.try(format($f$select public.update_receipt(%L, t.payload(jsonb_build_object('status', 'draft', 'property_id', null, 'lines', jsonb_build_array(t.line('', 5)))))$f$, :'dcr')) = 'OK', 'update of a draft keeps allowing an uncategorised line');
select t.check(t.try($$select public.create_receipt(t.payload(jsonb_build_object('status', 'draft', 'lines', jsonb_build_array(jsonb_build_object('net_cents', 1, 'tax_rate', 0, 'tax_cents', 0, 'gross_cents', 1)))), gen_random_uuid())$$) = 'OK', 'a draft line without the category_id key is accepted too');
select gen_random_uuid() as kuc \gset
select t.expect_err(format($f$select public.create_receipt(t.payload(jsonb_build_object('lines', jsonb_build_array(t.line('', 1)))), %L)$f$, :'kuc'), 'BB422', 'a non-draft line without category is invalid on create');
select t.check((select count(*) from public.receipts where client_key = :'kuc') = 0, '... and no receipt row remains');
select t.expect_err(format($f$select public.update_receipt(%L, t.payload(jsonb_build_object('lines', jsonb_build_array(t.line('', 5)))))$f$, :'dcr'), 'BB422', 'confirming a draft (status unchecked) with an uncategorised line is invalid');
select t.check((select status from public.receipts where id = :'dcr') = 'draft', '... and the receipt stays a draft');
select t.expect_err(format($f$update public.receipts set status = 'unchecked', property_id = 'b1000000-0000-4000-8000-000000000001', payer_id = 'a1000000-0000-4000-8000-000000000001' where id = %L; set constraints all immediate$f$, :'dcr'), 'BB422', 'a direct UPDATE draft -> unchecked with an uncategorised line is refused at commit');
select t.check((select status from public.receipts where id = :'dcr') = 'draft', '... and the receipt stays a draft');
select t.expect_err(format($f$insert into public.receipt_lines (receipt_id, pos, net_cents, tax_rate, tax_cents, gross_cents) values (%L, 9, 1, 0, 0, 1); set constraints all immediate$f$, :'r1'), 'BB422', 'a direct insert of an uncategorised line into a non-draft receipt is refused at commit');
select public.update_receipt(:'dcr', t.payload(jsonb_build_object('lines', jsonb_build_array(t.line(:'cat1', 5)))));
select t.check((select status from public.receipts where id = :'dcr') = 'unchecked', 'confirming the draft with a category works');

\warn -- update (Viktor, own unchecked receipt)
select public.update_receipt(:'r1', t.payload('{"supplier":"B"}'));
select t.check((select supplier from public.receipts where id = :'r1') = 'B', 'update changes the field');
select t.check((select changes from public.audit_log where receipt_id = :'r1' and action = 'update' order by id desc limit 1) = '{"supplier":["A","B"]}'::jsonb, 'audit: update entry holds {field: [old, new]} and nothing else');
select public.update_receipt(:'r1', t.payload(jsonb_build_object('supplier', 'B', 'lines', jsonb_build_array(t.line(:'cat2', 5)))));
select t.check((select array_agg(k) from audit_log a, jsonb_object_keys(a.changes) k where a.receipt_id = :'r1' and a.id = (select max(id) from audit_log where receipt_id = :'r1')) = array['lines'], 'audit: replacing the lines writes ONE entry with the single key "lines"');
select t.check((select changes -> 'lines' from public.audit_log where receipt_id = :'r1' order by id desc limit 1) =
  jsonb_build_array(
    '[{"netCents":10000,"taxRate":20,"taxCents":2000,"grossCents":12000,"categoryId":"c1000000-0000-4000-8000-000000000001"}]'::jsonb,
    '[{"netCents":5,"taxRate":0,"taxCents":0,"grossCents":5,"categoryId":"c1000000-0000-4000-8000-000000000002"}]'::jsonb), 'audit: the lines entry holds the old and the new lines as the app shows them');
select t.check((select count(*) from public.audit_log where receipt_id = :'r1' and action = 'update') = 2, 'audit: one entry per update call (2 so far)');
select t.check((select count(*) from public.receipt_lines where receipt_id = :'r1') = 1, 'update replaced the lines (not appended)');
select public.update_receipt(:'r1', t.payload(jsonb_build_object('supplier', 'C', 'lines', jsonb_build_array(t.line(:'cat2', 5), t.line(:'cat1', 7)))));
select t.check((select array_agg(k order by k) from audit_log a, jsonb_object_keys(a.changes) k where a.id = (select max(id) from audit_log where receipt_id = :'r1')) = array['lines', 'supplier'], 'audit: field and lines change in one call are one entry');
select public.update_receipt(:'r1', t.payload(jsonb_build_object('supplier', 'C', 'lines', jsonb_build_array(t.line(:'cat2', 5), t.line(:'cat1', 7)))));
select t.check((select changes from public.audit_log where receipt_id = :'r1' order by id desc limit 1) = '{}'::jsonb, 'audit: an update that changes nothing is logged with no changes (like the memory repo)');
select t.check((select array_agg(net_cents order by pos) from public.receipt_lines where receipt_id = :'r1') = array[5, 7]::bigint[], 'lines keep their order');
select t.check((select updated_by = :'viktor'::uuid from public.receipts where id = :'r1'), 'updated_by is the caller');
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"status":"checked"}'))$f$, :'r1'), 'BB422', 'a member cannot set status checked through update');
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"lines":[]}'))$f$, :'r1'), 'BB422', 'update to non-draft without lines is invalid');
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"payment_date":null}'))$f$, :'r1'), 'BB422', 'update to non-draft without payment date is invalid');
select t.expect_err(format($f$update public.receipts set payment_date = null where id = %L$f$, :'r1'), '23514', 'direct UPDATE clearing the payment date of a non-draft is refused');
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"supplier":"Z","lines":[{"net_cents":1,"tax_rate":0,"tax_cents":0,"gross_cents":1,"category_id":"%s"}]}'))$f$, :'r1', gen_random_uuid()), '23503', 'update with an unknown category fails');
select t.check((select supplier = 'C' from public.receipts where id = :'r1') and (select array_agg(net_cents order by pos) from public.receipt_lines where receipt_id = :'r1') = array[5, 7]::bigint[], 'failed update changed nothing (atomic)');

\warn -- Anna (admin) creates her own receipt; Viktor must not touch it
select t.login(t.user_anna());
select public.create_receipt(t.payload(jsonb_build_object('id', :'r2'::uuid)), :'k2') as r2c \gset
select t.login(t.user_viktor());
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"supplier":"X"}'))$f$, :'r2'), 'BB403', 'member cannot update a foreign receipt');
select t.expect_err(format($f$select public.delete_receipt(%L)$f$, :'r2'), 'BB403', 'member cannot delete a foreign receipt');
select t.check(t.rows_touched(format($f$update public.receipts set supplier = 'X' where id = %L$f$, :'r2')) = 0, 'member: direct UPDATE of a foreign receipt touches no row');
select t.check(t.rows_touched(format($f$delete from public.receipt_lines where receipt_id = %L$f$, :'r2')) = 0, 'member: direct DELETE of foreign lines touches no row');
select t.expect_err(format($f$insert into public.receipt_lines (receipt_id, pos, net_cents, tax_rate, tax_cents, gross_cents, category_id) values (%L, 9, 1, 0, 0, 1, %L)$f$, :'r2', :'cat1'), '42501', 'member cannot add lines to a foreign receipt');
select t.expect_err(format($f$insert into public.receipt_files (receipt_id, pos, path) values (%L, 9, 'receipts/' || %L || '/9.jpg')$f$, :'r2', :'r2'), '42501', 'member cannot add files to a foreign receipt');
select t.check((select supplier from public.receipts where id = :'r2') = 'A', 'the foreign receipt is untouched');
select t.check((select count(*) from public.receipts) >= 2, 'member reads receipts of others');

\warn -- direct writes: restrictions that hold for everybody
select t.expect_err($$delete from public.receipts$$, '42501', 'member cannot delete receipts physically');
select t.expect_err(format($f$update public.receipts set status = 'checked' where id = %L$f$, :'r1'), '42501', 'member cannot write status checked directly');
select t.expect_err(format($f$update public.receipts set created_by = %L where id = %L$f$, :'anna', :'r1'), 'BB403', 'member cannot hand a receipt to somebody else');
select t.expect_err($$insert into public.receipts (client_key, status) values (gen_random_uuid(), 'checked')$$, '42501', 'member cannot insert a checked receipt');
select t.expect_err(format($f$insert into public.receipts (client_key, status, created_by) values (gen_random_uuid(), 'draft', %L)$f$, :'anna'), '42501', 'member cannot insert a receipt in somebody else''s name');
select t.check(t.rows_touched($$insert into public.receipts (client_key, status) values (gen_random_uuid(), 'draft')$$) = 1, 'member can insert a draft directly (policy allows any holder)');
select t.expect_err(format($f$update public.receipts set seq_no = 999 where id = %L$f$, :'r1'), 'BB403', 'seq_no cannot be changed');
select t.expect_err(format($f$update public.receipts set client_key = gen_random_uuid() where id = %L$f$, :'r1'), 'BB403', 'client_key cannot be changed');
select t.expect_err($$insert into public.audit_log (receipt_id, action) select id, 'update' from public.receipts limit 1$$, '42501', 'member cannot write the audit log');
select t.expect_err($$delete from public.audit_log$$, '42501', 'member cannot delete audit entries');
select t.expect_err($$update public.audit_log set action = 'create'$$, '42501', 'member cannot edit audit entries');

\warn -- forged columns on direct INSERT (a member must not choose numbers, authors or times)
select t.login(t.user_viktor());
select t.expect_err($$insert into public.receipts (client_key, status, seq_no) values (gen_random_uuid(), 'draft', 900000)$$, '42501', 'forge: seq_no on insert');
select t.expect_err($$insert into public.receipts (client_key, status, created_at) values (gen_random_uuid(), 'draft', '2000-01-01')$$, '42501', 'forge: created_at on insert');
select t.expect_err($$insert into public.receipts (client_key, status, updated_at) values (gen_random_uuid(), 'draft', '2000-01-01')$$, '42501', 'forge: updated_at on insert');
select t.expect_err(format($f$insert into public.receipts (client_key, status, updated_by) values (gen_random_uuid(), 'draft', %L)$f$, :'anna'), '42501', 'forge: updated_by on insert');
select t.expect_err($$insert into public.receipts (client_key, status, deleted_at) values (gen_random_uuid(), 'draft', now())$$, '42501', 'forge: deleted_at on insert');
select t.expect_err($$insert into public.documents (id, property_id, title, kind, file_path, created_at) values ('d0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'x', 'lease', 'documents/d0000000-0000-4000-8000-000000000001.pdf', '2000-01-01')$$, '42501', 'forge: documents.created_at on insert');
select t.check((select count(*) from public.receipts where seq_no = 900000 or created_at < '2001-01-01') = 0, 'no forged receipt exists');
select t.check(public.create_receipt(t.payload(), gen_random_uuid()) is not null, 'creating still works after the attempts to squat numbers');
select t.expect_err(format($f$select public.create_receipt(t.payload(jsonb_build_object('id', %L::uuid)), gen_random_uuid())$f$, :'r1'), 'BB422', 'an id that exists already is reported as invalid');
select t.login(t.user_anna());
select t.expect_err($$insert into public.receipts (client_key, status, seq_no) values (gen_random_uuid(), 'draft', 900000)$$, '42501', 'forge: admin cannot choose seq_no either');

\warn -- status rules that hold on every path (direct UPDATE by an admin)
select t.login(t.user_anna());
select public.create_receipt(t.payload('{"status":"draft"}'), gen_random_uuid()) as dr \gset
select public.create_receipt(t.payload(), gen_random_uuid()) as ck \gset
select public.set_checked(:'ck', true);
select t.expect_err(format($f$update public.receipts set status = 'checked' where id = %L$f$, :'dr'), 'BB422', 'a draft cannot be set to checked by a direct UPDATE');
select t.check((select status from public.receipts where id = :'dr') = 'draft', 'the draft is still a draft');
select t.expect_err(format($f$update public.receipts set status = 'draft' where id = %L$f$, :'ck'), 'BB422', 'a checked receipt cannot be turned into a draft by a direct UPDATE');
select t.check((select status from public.receipts where id = :'ck') = 'checked', 'the receipt is still checked');

\warn -- only a draft stays a draft (update_receipt and direct UPDATE)
select t.login(t.user_viktor());
select public.create_receipt(t.payload(), gen_random_uuid()) as un \gset
select public.create_receipt(t.payload('{"status":"draft","property_id":null}'), gen_random_uuid()) as dd \gset
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"status":"draft"}'))$f$, :'un'), 'BB422', 'member: update_receipt unchecked -> draft is invalid');
select t.expect_err(format($f$update public.receipts set status = 'draft' where id = %L$f$, :'un'), 'BB422', 'member: direct UPDATE unchecked -> draft is refused');
select t.try(format($f$select public.update_receipt(%L, t.payload('{"status":"draft","property_id":null,"supplier":"D2"}'))$f$, :'dd')) as ddres \gset
select t.check(:'ddres' = 'OK' and (select status = 'draft' and supplier = 'D2' from public.receipts where id = :'dd'), 'a draft may be updated and stay a draft');
select t.login(t.user_anna());
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"status":"draft"}'))$f$, :'un'), 'BB422', 'admin: update_receipt unchecked -> draft is invalid');
select t.expect_err(format($f$update public.receipts set status = 'draft' where id = %L$f$, :'un'), 'BB422', 'admin: direct UPDATE unchecked -> draft is refused');
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"status":"draft"}'))$f$, :'ck'), 'BB422', 'admin: update_receipt on a checked receipt with status draft is invalid');
select t.check((select status from public.receipts where id = :'un') = 'unchecked' and (select status from public.receipts where id = :'ck') = 'checked', 'the receipts kept their status');

\warn -- check / uncheck (admin only)
select t.login(t.user_viktor());
select t.expect_err(format($f$select public.set_checked(%L, true)$f$, :'r1'), 'BB403', 'member cannot call set_checked');
select t.login(t.user_bernd());
select t.check(public.set_checked(:'r1', true) = :'r1'::uuid, 'admin checks a receipt (not her own, not his own)');
select t.check((select status from public.receipts where id = :'r1') = 'checked', 'status is checked');
select t.check((select array_agg(action order by id) from public.audit_log where receipt_id = :'r1' and action in ('check','uncheck')) = array['check'], 'audit: "check" entry');
select t.check((select changes from public.audit_log where receipt_id = :'r1' and action = 'check') = '{}'::jsonb, 'audit: check entry has no field changes');
select t.login(t.user_viktor());
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"supplier":"D"}'))$f$, :'r1'), 'BB403', 'member cannot update his own receipt once it is checked');
select t.expect_err(format($f$select public.delete_receipt(%L)$f$, :'r1'), 'BB403', 'member cannot delete his own receipt once it is checked');
select t.check(t.rows_touched(format($f$update public.receipts set supplier = 'D' where id = %L$f$, :'r1')) = 0, 'member: direct UPDATE of a checked receipt touches no row');
select t.check(t.rows_touched(format($f$delete from public.receipt_lines where receipt_id = %L$f$, :'r1')) = 0, 'member: direct DELETE of lines of a checked receipt touches no row');
select t.expect_err(format($f$select public.set_checked(%L, false)$f$, :'r1'), 'BB403', 'member cannot uncheck');
select t.login(t.user_anna());
select public.update_receipt(:'r1', t.payload('{"supplier":"E","status":"checked"}'));
select t.check((select supplier = 'E' and status = 'checked' from public.receipts where id = :'r1'), 'admin may change a checked receipt; it stays checked');
select t.check((select changes from public.audit_log where receipt_id = :'r1' order by id desc limit 1) = jsonb_build_object('supplier', jsonb_build_array('C', 'E'), 'lines', jsonb_build_array(
    '[{"netCents":5,"taxRate":0,"taxCents":0,"grossCents":5,"categoryId":"c1000000-0000-4000-8000-000000000002"},{"netCents":7,"taxRate":0,"taxCents":0,"grossCents":7,"categoryId":"c1000000-0000-4000-8000-000000000001"}]'::jsonb,
    '[{"netCents":10000,"taxRate":20,"taxCents":2000,"grossCents":12000,"categoryId":"c1000000-0000-4000-8000-000000000001"}]'::jsonb)), 'audit: admin update entry has supplier and lines');
select t.expect_err(format($f$select public.update_receipt(%L, t.payload('{"status":"draft","property_id":null,"lines":[]}'))$f$, :'r1'), 'BB422', 'a checked receipt must stay valid: update to an empty draft is invalid');
select t.check((select status = 'checked' and property_id is not null from public.receipts where id = :'r1') and (select count(*) from public.receipt_lines where receipt_id = :'r1') = 1, '... and nothing was changed');
select public.update_receipt(:'r1', t.payload('{"supplier":"E","status":"unchecked"}'));
select t.check((select status from public.receipts where id = :'r1') = 'checked', 'update with status unchecked cannot uncheck (the effective status stays checked)');
select public.set_checked(:'r1', false);
select t.check((select status from public.receipts where id = :'r1') = 'unchecked', 'admin unchecks');
select t.check((select array_agg(action order by id) from public.audit_log where receipt_id = :'r1' and action in ('check','uncheck')) = array['check','uncheck'], 'audit: check then uncheck');
select t.login(t.user_viktor());
select public.update_receipt(:'r1', t.payload('{"supplier":"F"}'));
select t.check((select supplier from public.receipts where id = :'r1') = 'F', 'member edits his own receipt again after it was unchecked');

\warn -- set_checked / update / delete: unknown ids and drafts
select t.login(t.user_anna());
select public.create_receipt(t.payload('{"status":"draft"}'), gen_random_uuid()) as draft \gset
select t.expect_err(format($f$select public.set_checked(%L, true)$f$, :'draft'), 'BB422', 'a draft cannot be checked');
select t.expect_err($$select public.set_checked(gen_random_uuid(), true)$$, 'BB404', 'set_checked: unknown id is not found');
select t.expect_err($$select public.update_receipt(gen_random_uuid(), t.payload())$$, 'BB404', 'update_receipt: unknown id is not found');
select t.expect_err($$select public.delete_receipt(gen_random_uuid())$$, 'BB404', 'delete_receipt: unknown id is not found');
select t.expect_err($$delete from public.receipts$$, '42501', 'admin cannot delete receipts physically either');
select t.expect_err($$update public.receipts set seq_no = 999$$, 'BB403', 'admin cannot change seq_no');
select t.expect_err($$delete from public.audit_log$$, '42501', 'admin cannot delete audit entries');
select t.expect_err($$insert into public.audit_log (receipt_id, action) select id, 'update' from public.receipts limit 1$$, '42501', 'admin cannot write audit entries');

\warn -- soft delete
select t.login(t.user_viktor());
select public.create_receipt(t.payload(jsonb_build_object('id', :'r3'::uuid)), :'k3');
select public.delete_receipt(:'r3');
select t.check((select deleted_at is not null from public.receipts where id = :'r3'), 'delete sets deleted_at');
select t.check((select count(*) from public.receipt_lines where receipt_id = :'r3') = 1, 'nothing is deleted physically: the lines remain');
select t.check((select array_agg(action order by id) from public.audit_log where receipt_id = :'r3') = array['create', 'delete'], 'audit: create, delete');
select t.check((select count(*) from public.receipts where id = :'r3') = 1, 'a deleted receipt can still be read by id');
select t.expect_err(format($f$select public.delete_receipt(%L)$f$, :'r3'), 'BB404', 'deleting twice: not found');
select t.expect_err(format($f$select public.update_receipt(%L, t.payload())$f$, :'r3'), 'BB404', 'updating a deleted receipt: not found');
select t.login(t.user_anna());
select t.expect_err(format($f$select public.set_checked(%L, true)$f$, :'r3'), 'BB404', 'checking a deleted receipt: not found');
select t.expect_err(format($f$update public.receipts set supplier = 'Z' where id = %L$f$, :'r3'), 'BB404', 'even a direct admin UPDATE of a deleted receipt is refused');
select t.expect_err(format($f$update public.receipts set deleted_at = null where id = %L$f$, :'r3'), 'BB404', 'a deleted receipt cannot be restored');
select public.create_receipt(t.payload(jsonb_build_object('id', :'r4'::uuid)), :'k4');
select public.set_checked(:'r4', true);
select public.delete_receipt(:'r4');
select t.check((select deleted_at is not null from public.receipts where id = :'r4'), 'admin may delete a checked receipt');
select t.check((select array_agg(action order by id) from public.audit_log where receipt_id = :'r4') = array['create', 'check', 'delete'], 'audit: create, check, delete');

\warn -- sequence numbers are never reused
select t.check((select count(distinct seq_no) = count(*) from public.receipts), 'seq_no is unique across receipts');
select t.check((select seq_no from public.receipts where id = :'r3') < (select seq_no from public.receipts where id = :'r4'), 'seq_no increases with creation order');
select max(seq_no) as maxseq from public.receipts \gset
select public.create_receipt(t.payload(), gen_random_uuid()) as r5 \gset
select t.check((select seq_no from public.receipts where id = :'r5') > :maxseq, 'a new receipt gets a number above all earlier ones, deleted or not');

\warn -- audit visibility
select t.login(t.user_viktor());
select t.check((select count(*) from public.audit_log) > 0, 'member can read the audit log');
select t.login(t.user_stranger());
select t.check((select count(*) from public.audit_log) = 0 and (select count(*) from public.receipts) = 0, 'stranger sees no audit entries and no receipts');
