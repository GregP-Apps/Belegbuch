import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test, vi } from 'vitest';
import type { ReceiptInput } from '../domain/types';
import { createSupabaseRepo, SIGNED_URL_SECONDS } from './supabaseRepo';

// Flow tests with a hand-made stand-in for the Supabase client. They check what the repo does
// around uploads, the create function and clean-up; the real service is covered by
// supabaseRepo.int.test.ts, which needs a project.

const KEY = '3f2b8c1e-5d4a-4b7e-9c2a-1d2e3f4a5b6c';
const input: ReceiptInput = {
  supplier: 'A', invoiceDate: '2026-03-01', invoiceNo: '1', propertyId: 'p', payerId: 'q',
  paymentDate: '2026-03-02', paymentMethod: 'card', note: '', status: 'unchecked',
  lines: [{ netCents: 1, taxRate: 0, taxCents: 0, grossCents: 1, categoryId: 'c' }],
};
const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

interface RpcCall { name: string; args: Record<string, unknown> }

function fakeClient(rpcResult: () => { data?: unknown; error?: unknown } | Promise<never>) {
  const stored = new Set<string>();
  const log: string[] = [];
  const rpcCalls: RpcCall[] = [];
  const signed = vi.fn(async (path: string, seconds: number) => ({ data: { signedUrl: `https://s/${path}?e=${seconds}` }, error: null }));
  const bucket = {
    upload: vi.fn(async (path: string): Promise<{ data: unknown; error: unknown }> => {
      log.push(`upload ${path}`);
      if (stored.has(path)) {
        return { data: null, error: { name: 'StorageApiError', status: 400, statusCode: '409', code: 'ResourceAlreadyExists', message: 'The resource already exists' } };
      }
      stored.add(path);
      return { data: { path }, error: null };
    }),
    remove: vi.fn(async (paths: string[]) => {
      log.push(`remove ${paths.join(',')}`);
      paths.forEach((p) => stored.delete(p));
      return { data: [], error: null };
    }),
    createSignedUrl: signed,
  };
  const receiptRow = {
    id: KEY, seq_no: 1, supplier: 'A', invoice_date: '2026-03-01', invoice_no: '1', property_id: 'p', payer_id: 'q',
    payment_date: '2026-03-02', payment_method: 'card', note: '', status: 'unchecked', created_by: 'u',
    created_at: 't', updated_by: 'u', updated_at: 't', deleted_at: null, receipt_lines: [], receipt_files: [],
  };
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: receiptRow, error: null }) };
  const client = {
    storage: { from: () => bucket },
    rpc: async (name: string, args: Record<string, unknown>) => {
      log.push(`rpc ${name}`);
      rpcCalls.push({ name, args });
      return rpcResult();
    },
    from: () => query,
  };
  return { client: client as unknown as SupabaseClient, stored, log, rpcCalls, bucket, signed };
}

describe('createSupabaseRepo.createReceipt', () => {
  test('uploads under receipts/<id>/<n>.<ext> first, then calls create_receipt with the same paths', async () => {
    const f = fakeClient(() => ({ data: KEY, error: null }));
    const receipt = await createSupabaseRepo(f.client).createReceipt(input, [file('a.JPG'), file('b.pdf')], KEY);
    expect(receipt.id).toBe(KEY);
    expect(f.log).toEqual([`upload receipts/${KEY}/1.jpg`, `upload receipts/${KEY}/2.pdf`, 'rpc create_receipt']);
    expect(f.rpcCalls[0].args).toMatchObject({ client_key: KEY });
    expect(f.rpcCalls[0].args.payload).toMatchObject({
      id: KEY, supplier: 'A',
      files: [{ path: `receipts/${KEY}/1.jpg`, name: 'a.JPG' }, { path: `receipts/${KEY}/2.pdf`, name: 'b.pdf' }],
    });
  });

  test('a refused create removes the files this call uploaded', async () => {
    const f = fakeClient(() => ({ error: { code: 'BB422', message: 'invalid: x' } }));
    await expect(createSupabaseRepo(f.client).createReceipt(input, [file('a.jpg'), file('b.jpg')], KEY)).rejects.toThrow('invalid');
    expect(f.stored.size).toBe(0);
    expect(f.log.at(-1)).toBe(`remove receipts/${KEY}/1.jpg,receipts/${KEY}/2.jpg`);
  });

  test('a lost answer (network) keeps the files: the receipt may exist', async () => {
    const f = fakeClient(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(createSupabaseRepo(f.client).createReceipt(input, [file('a.jpg')], KEY)).rejects.toThrow('network');
    expect(f.stored.size).toBe(1);
    expect(f.bucket.remove).not.toHaveBeenCalled();
  });

  test('retrying with the same key uploads no second copy and never removes the first one', async () => {
    let answer: { data?: unknown; error?: unknown } | Promise<never> = Promise.reject(new TypeError('Failed to fetch'));
    const f = fakeClient(() => answer);
    const repo = createSupabaseRepo(f.client);
    await expect(repo.createReceipt(input, [file('a.jpg')], KEY)).rejects.toThrow('network');
    answer = { error: { code: 'BB403', message: 'forbidden: x' } };
    await expect(repo.createReceipt(input, [file('a.jpg')], KEY)).rejects.toThrow('forbidden');
    expect(f.stored.size).toBe(1);           // still the first copy
    expect(f.bucket.remove).not.toHaveBeenCalled(); // the retry uploaded nothing, so it removes nothing
    answer = { data: KEY, error: null };
    expect((await repo.createReceipt(input, [file('a.jpg')], KEY)).id).toBe(KEY);
    expect(f.stored.size).toBe(1);
  });

  test('a failed upload stops before the function is called and cleans up earlier uploads', async () => {
    const f = fakeClient(() => ({ data: KEY, error: null }));
    f.bucket.upload.mockImplementationOnce(async (path: string) => { f.stored.add(path); return { data: { path }, error: null }; })
      .mockImplementationOnce(async () => ({ data: null, error: { name: 'StorageApiError', status: 400, statusCode: '403', message: 'new row violates row-level security policy' } }));
    await expect(createSupabaseRepo(f.client).createReceipt(input, [file('a.jpg'), file('b.jpg')], KEY)).rejects.toThrow('forbidden');
    expect(f.rpcCalls).toHaveLength(0);
    expect(f.stored.size).toBe(0);
  });

  test('a client key that is no UUID is invalid', async () => {
    const f = fakeClient(() => ({ data: KEY, error: null }));
    await expect(createSupabaseRepo(f.client).createReceipt(input, [], 'k1')).rejects.toThrow('invalid');
    expect(f.log).toEqual([]);
  });
});

describe('createSupabaseRepo files and ids', () => {
  test('fileUrl asks for 60 seconds and reuses the URL instead of signing on every render', async () => {
    const f = fakeClient(() => ({ data: null, error: null }));
    const repo = createSupabaseRepo(f.client);
    const a = await repo.fileUrl('receipts/x/1.jpg');
    const b = await repo.fileUrl('receipts/x/1.jpg');
    expect(a).toBe(b);
    expect(SIGNED_URL_SECONDS).toBe(60);
    expect(f.signed).toHaveBeenCalledTimes(1);
    expect(f.signed).toHaveBeenCalledWith('receipts/x/1.jpg', 60);
  });

  test('an id that cannot be a UUID is not_found without asking the server', async () => {
    const f = fakeClient(() => ({ data: null, error: null }));
    const repo = createSupabaseRepo(f.client);
    await expect(repo.getReceipt('nope')).rejects.toThrow('not_found');
    await expect(repo.updateReceipt('nope', input)).rejects.toThrow('not_found');
    await expect(repo.setChecked('nope', true)).rejects.toThrow('not_found');
    await expect(repo.deleteReceipt('nope')).rejects.toThrow('not_found');
    expect(f.rpcCalls).toHaveLength(0);
  });
});
