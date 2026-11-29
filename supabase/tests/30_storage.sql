-- Storage policies on the private bucket `files`.
\set anna 'aaaaaaaa-0000-4000-8000-000000000001'
\set viktor 'aaaaaaaa-0000-4000-8000-000000000003'
\warn -- upload
select t.login(t.user_viktor());
select gen_random_uuid() as o1, gen_random_uuid() as o2 \gset
select t.check(t.rows_touched(format($f$insert into storage.objects (bucket_id, name) values ('files', 'receipts/%s/1.jpg')$f$, :'o1')) = 1, 'member uploads a receipt file');
select t.check(t.rows_touched(format($f$insert into storage.objects (bucket_id, name) values ('files', 'documents/%s.pdf')$f$, :'o2')) = 1, 'member uploads a document file');
select t.expect_err($$insert into storage.objects (bucket_id, name) values ('files', 'elsewhere/x.jpg')$$, '42501', 'only receipts/ and documents/ paths');
select t.expect_err($$insert into storage.objects (bucket_id, name) values ('public-stuff', 'receipts/x/1.jpg')$$, '42501', 'only the bucket files is writable');
select t.check((select owner_id = :'viktor'::uuid::text from storage.objects where name like 'documents/%'), 'the uploader is recorded');

select t.login(t.user_stranger());
select t.expect_err($$insert into storage.objects (bucket_id, name) values ('files', 'receipts/x/1.jpg')$$, '42501', 'a user without profile cannot upload');
select t.check((select count(*) from storage.objects) = 0, 'a user without profile cannot read files');
select t.login(null);
select t.expect_err($$insert into storage.objects (bucket_id, name) values ('files', 'receipts/x/1.jpg')$$, '42501', 'not signed in: no upload');
select t.check((select count(*) from storage.objects) = 0, 'not signed in: no files visible');

\warn -- read
select t.login(t.user_anna());
select t.check((select count(*) from storage.objects) = 2, 'admin reads files uploaded by others');
select t.login(t.user_viktor());
select t.check((select count(*) from storage.objects) = 2, 'member reads files');

\warn -- no update, not even by upsert
select t.check(t.rows_touched($$update storage.objects set name = name || 'x'$$) = 0, 'member: update touches no object');
select t.login(t.user_anna());
select t.check(t.rows_touched($$update storage.objects set name = name || 'x'$$) = 0, 'admin: update touches no object');
select t.expect_err(format($f$insert into storage.objects (bucket_id, name) values ('files', 'documents/%s.pdf') on conflict (bucket_id, name) do update set metadata = '{}'$f$, :'o2'), '42501', 'upsert over an existing file is refused');

\warn -- delete: admin always; the uploader only while nothing references the file
-- Referenced files, created the real way: Viktor uploads, then creates the receipt that references the file.
select gen_random_uuid() as rr1, gen_random_uuid() as rr2 \gset
select t.login(t.user_viktor());
select format('receipts/%s/1.jpg', :'rr1') as refd, format('receipts/%s/1.jpg', :'rr2') as refd2 \gset
insert into storage.objects (bucket_id, name) values ('files', :'refd'), ('files', :'refd2');
select t.check((select count(*) from storage.objects where name in (:'refd', :'refd2') and owner_id = :'viktor') = 2, 'the uploads are owned by Viktor (so only the reference check can protect them)');
select public.create_receipt(t.payload(jsonb_build_object('id', :'rr1'::uuid, 'files', jsonb_build_array(jsonb_build_object('path', :'refd')))), gen_random_uuid());
select public.create_receipt(t.payload(jsonb_build_object('id', :'rr2'::uuid, 'files', jsonb_build_array(jsonb_build_object('path', :'refd2')))), gen_random_uuid());
select t.check(t.rows_touched(format($f$delete from storage.objects where name = %L$f$, :'refd2')) = 0, 'member cannot delete the file of his own UNCHECKED receipt');
select t.login(t.user_anna());
select public.set_checked(:'rr1', true);
select t.login(t.user_viktor());
select t.check(t.rows_touched(format($f$delete from storage.objects where name = %L$f$, :'refd')) = 0, 'member cannot delete a file that a checked receipt references');
select t.check((select count(*) from storage.objects where name in (:'refd', :'refd2')) = 2, 'both referenced files are still there');
select t.expect_err(format($f$insert into storage.objects (bucket_id, name) values ('files', %L)$f$, :'refd'), '23505', 'member cannot replace a referenced file by uploading it again');
select t.check(t.rows_touched(format($f$delete from storage.objects where name = 'documents/%s.pdf'$f$, :'o2')) = 1, 'member removes his own unreferenced upload (clean-up after a failed save)');
select t.login(t.user_bernd());
select t.check(t.rows_touched(format($f$delete from storage.objects where name = 'receipts/%s/1.jpg'$f$, :'o1')) = 1, 'admin deletes any file');
select t.login(t.user_anna());
select t.check(t.rows_touched(format($f$delete from storage.objects where name = %L$f$, :'refd')) = 1, 'admin deletes a referenced file');
select t.rows_touched(format($f$delete from storage.objects where name = %L$f$, :'refd2'));
select t.login(t.user_anna());
insert into storage.objects (bucket_id, name) values ('files', 'documents/' || gen_random_uuid() || '.pdf');
select t.login(t.user_viktor());
select t.check(t.rows_touched($$delete from storage.objects$$) = 0, 'member cannot delete other people''s files');

\warn -- documents table
select t.login(t.user_viktor());
select gen_random_uuid() as d1 \gset
select t.check(t.rows_touched(format($f$insert into public.documents (id, property_id, title, kind, file_path) values (%L, 'b1000000-0000-4000-8000-000000000001', 'Mietvertrag', 'lease', 'documents/%s.pdf')$f$, :'d1', :'d1')) = 1, 'member adds a document');
select t.expect_err(format($f$insert into public.documents (id, property_id, title, kind, file_path) values (gen_random_uuid(), 'b1000000-0000-4000-8000-000000000001', 'x', 'lease', 'documents/other.pdf')$f$), '23514', 'document path must contain its own id');
select t.expect_err(format($f$insert into public.documents (id, property_id, title, kind, file_path, created_by) values (gen_random_uuid(), 'b1000000-0000-4000-8000-000000000001', 'x', 'lease', 'documents/z.pdf', %L)$f$, :'anna'), '42501', 'a document cannot be added in somebody else''s name');
select t.expect_err(format($f$select public.delete_doc(%L)$f$, :'d1'), 'BB403', 'member cannot delete a document (function)');
select t.check(t.rows_touched($$delete from public.documents$$) = 0, 'member cannot delete a document (direct)');
select t.expect_err($$update public.documents set title = 'x'$$, '42501', 'nobody updates documents');
select t.login(t.user_anna());
select t.check((select count(*) from public.documents) = 1, 'admin reads the document');
select t.check(public.delete_doc(:'d1') = 'documents/' || :'d1' || '.pdf', 'admin deletes the document and gets the storage path back');
select t.expect_err(format($f$select public.delete_doc(%L)$f$, :'d1'), 'BB404', 'deleting twice: not found');
select t.check((select count(*) from public.documents) = 0, 'the document is gone');
