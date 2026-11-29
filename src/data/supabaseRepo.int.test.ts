/// <reference types="node" />
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test } from 'vitest';
import type { ReceiptInput } from '../domain/types';
import { runRepoContract, type RepoHarness, type RepoSessions } from './repoContract';
import { createSupabaseRepo } from './supabaseRepo';

/**
 * Runs the shared repo contract and a few security checks against a REAL Supabase project.
 * Skipped unless all of these are set (shell, or an untracked .env.test.local):
 *   SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY,
 *   SUPABASE_TEST_ADMIN_EMAIL, SUPABASE_TEST_ADMIN_PASSWORD   (Anna, role admin, lang de)
 *   SUPABASE_TEST_MEMBER_EMAIL, SUPABASE_TEST_MEMBER_PASSWORD (Viktor, role member)
 * Use a separate TEST project: the tests create receipts, payers, categories and files that the
 * app can never delete again. Run with `npm run test:int`.
 */
const env = process.env;
const url = env.SUPABASE_TEST_URL ?? '';
const anonKey = env.SUPABASE_TEST_ANON_KEY ?? '';
const login = {
  admin: { email: env.SUPABASE_TEST_ADMIN_EMAIL ?? '', password: env.SUPABASE_TEST_ADMIN_PASSWORD ?? '' },
  member: { email: env.SUPABASE_TEST_MEMBER_EMAIL ?? '', password: env.SUPABASE_TEST_MEMBER_PASSWORD ?? '' },
};
const configured = Boolean(
  url && anonKey && login.admin.email && login.admin.password && login.member.email && login.member.password);

const newClient = (): SupabaseClient => createClient(url, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

interface World extends RepoSessions { adminClient: SupabaseClient; memberClient: SupabaseClient; anonClient: SupabaseClient }
let world: Promise<World> | undefined;
function open(): Promise<World> {
  world ??= (async () => {
    const [adminClient, memberClient, anonClient] = [newClient(), newClient(), newClient()];
    const admin = createSupabaseRepo(adminClient);
    const member = createSupabaseRepo(memberClient);
    await admin.signIn(login.admin.email, login.admin.password);
    await member.signIn(login.member.email, login.member.password);
    return { admin, member, signedOut: createSupabaseRepo(anonClient), adminClient, memberClient, anonClient };
  })();
  return world;
}

const harness: RepoHarness = {
  open,
  adminLogin: login.admin,
  wrongLogin: { email: login.admin.email, password: `wrong-${globalThis.crypto.randomUUID()}` },
};

const input = (f: { property: string; payer: string; category: string }): ReceiptInput => ({
  supplier: 'int-test', invoiceDate: '2026-03-01', invoiceNo: `int-${globalThis.crypto.randomUUID()}`,
  propertyId: f.property, payerId: f.payer, paymentDate: '2026-03-02', paymentMethod: 'card', note: '',
  status: 'unchecked',
  lines: [{ netCents: 100, taxRate: 20, taxCents: 20, grossCents: 120, categoryId: f.category }],
});

describe.skipIf(!configured)('Supabase (real project)', () => {
  runRepoContract('supabaseRepo', () => harness);

  async function fixtures() {
    const w = await open();
    const [props, payers, cats] = await Promise.all([w.admin.listProperties(), w.admin.listPayers(), w.admin.listCategories()]);
    return { w, f: { property: props[0].id, payer: payers[0].id, category: cats[0].id } };
  }

  test('nicht angemeldet: listReceipts liefert Fehler/leer und Storage-Abruf scheitert', async () => {
    const { w, f } = await fixtures();
    const receipt = await w.admin.createReceipt(input(f), [new File(['x'], 'a.jpg', { type: 'image/jpeg' })], globalThis.crypto.randomUUID());
    const listed = await w.signedOut.listReceipts().then((r) => r, (e: Error) => e);
    if (Array.isArray(listed)) expect(listed).toEqual([]);
    else expect(listed.message).toBe('forbidden');
    await expect(w.signedOut.fileBlob(receipt.files[0].path)).rejects.toThrow();
    await expect(w.signedOut.fileUrl(receipt.files[0].path)).rejects.toThrow();
    // ... and the plain object URL of a private bucket gives nothing either
    const plain = await fetch(`${url}/storage/v1/object/files/${receipt.files[0].path}`, { headers: { apikey: anonKey } });
    expect(plain.ok).toBe(false);
  });

  test('signierte URL läuft ab (expiresIn 60 s gesetzt)', async () => {
    const { w, f } = await fixtures();
    const receipt = await w.admin.createReceipt(input(f), [new File(['x'], 'a.jpg', { type: 'image/jpeg' })], globalThis.crypto.randomUUID());
    const signed = await w.admin.fileUrl(receipt.files[0].path);
    const token = new URL(signed).searchParams.get('token');
    expect(token).toBeTruthy();
    const payload = JSON.parse(Buffer.from(token!.split('.')[1], 'base64url').toString()) as { exp: number };
    const secondsLeft = payload.exp - Date.now() / 1000;
    expect(secondsLeft).toBeGreaterThan(0);
    expect(secondsLeft).toBeLessThanOrEqual(61); // 60 s plus a second of clock difference
    expect((await fetch(signed)).ok).toBe(true);
  });

  test('ein Mitglied kann seine Rolle nicht ändern und keinen Beleg physisch löschen', async () => {
    const { w, f } = await fixtures();
    const me = (await w.member.currentUser())!;
    const promote = await w.memberClient.from('profiles').update({ role: 'admin' }).eq('id', me.id).select();
    expect(promote.error).not.toBeNull();
    expect((await w.member.currentUser())!.role).toBe('member');
    const receipt = await w.member.createReceipt(input(f), [], globalThis.crypto.randomUUID());
    const del = await w.memberClient.from('receipts').delete().eq('id', receipt.id).select();
    expect(del.error !== null || (del.data ?? []).length === 0).toBe(true);
    expect((await w.member.getReceipt(receipt.id)).deletedAt).toBeNull();
  });

  test('ein erneuter Versuch mit demselben clientKey lädt keine zweite Kopie hoch', async () => {
    const { w, f } = await fixtures();
    const key = globalThis.crypto.randomUUID();
    const files = [new File(['x'], 'a.jpg', { type: 'image/jpeg' })];
    const first = await w.member.createReceipt(input(f), files, key);
    const again = await w.member.createReceipt(input(f), files, key);
    expect(again.id).toBe(first.id);
    const { data, error } = await w.memberClient.storage.from('files').list(`receipts/${first.id}`);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  test('ein Mitglied kann den Upload eines fehlgeschlagenen Speicherns wieder entfernen, aber keine Belegdatei', async () => {
    const { w, f } = await fixtures();
    const orphan = `receipts/${globalThis.crypto.randomUUID()}/1.jpg`;
    const bucket = w.memberClient.storage.from('files');
    expect((await bucket.upload(orphan, new Blob(['x']), { contentType: 'image/jpeg' })).error).toBeNull();
    expect((await bucket.remove([orphan])).error).toBeNull();
    expect((await bucket.list(orphan.split('/').slice(0, 2).join('/'))).data).toHaveLength(0);

    const receipt = await w.member.createReceipt(input(f), [new File(['x'], 'a.jpg', { type: 'image/jpeg' })], globalThis.crypto.randomUUID());
    await bucket.remove([receipt.files[0].path]);
    await expect(w.member.fileBlob(receipt.files[0].path)).resolves.toBeInstanceOf(Blob);
  });
});
