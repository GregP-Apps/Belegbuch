import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuditEntry, Category, Doc, Lang, Payer, Property, Receipt, ReceiptFilter, User } from '../domain/types';
import type { Repo } from './repo';
import { createSignedUrlCache } from './signedUrlCache';
import { documentFilePath, FILES_BUCKET, receiptFilePath } from './storagePaths';
import { mapError } from './supabaseErrors';
import {
  auditFromRow, categoryFromRow, categoryToRow, createReceiptPayload, docFromRow, docToRow, payerFromRow,
  propertyFromRow, receiptFromRow, receiptPayload, userFromRow, type AuditRow, type CategoryRow, type DocRow,
  type PayerRow, type ProfileRow, type PropertyRow, type ReceiptRow,
} from './supabaseMapping';
import { isUuid, newUuid } from './uuid';

const RECEIPT_SELECT = '*, receipt_lines(*), receipt_files(*)';
const PAGE = 1000;
/** Lifetime requested for signed URLs. The cache reuses a URL for less than this. */
export const SIGNED_URL_SECONDS = 60;
const SIGNED_URL_REUSE_MS = 50_000;

interface Result<T> { data: T | null; error: unknown }

/** Awaits a Supabase call; a returned error or a thrown failure becomes the app's error code. */
async function run<T>(call: PromiseLike<Result<T>>): Promise<T> {
  let res: Result<T>;
  try {
    res = await call;
  } catch (e) {
    throw mapError(e);
  }
  if (res.error) throw mapError(res.error);
  return res.data as T;
}

const notFound = () => new Error('not_found');

/** True when the server answered with a refusal; false for 'network', where it may still have done the work. */
const refused = (e: unknown): boolean => e instanceof Error && e.message !== 'network';

/** Receipt, payer, ... ids are UUIDs; anything else cannot exist. */
function requireId(id: string): string {
  if (!isUuid(id)) throw notFound();
  return id;
}

function matchesText(r: Receipt, text: string): boolean {
  const t = text.toLowerCase();
  return [r.supplier, r.note, r.invoiceNo].some((s) => s.toLowerCase().includes(t));
}

/**
 * `Repo` on Supabase. Written against the migrations in supabase/migrations; the database enforces
 * every permission (row level security), so this class only translates and maps errors.
 * Receipt ids are chosen here: the id equals the client key, so a retry after a lost answer
 * addresses the same storage paths and the same receipt.
 */
export function createSupabaseRepo(client: SupabaseClient): Repo {
  const bucket = () => client.storage.from(FILES_BUCKET);
  const urls = createSignedUrlCache(async (path) => {
    const data = await run(bucket().createSignedUrl(path, SIGNED_URL_SECONDS));
    return (data as { signedUrl: string }).signedUrl;
  }, { ttlMs: SIGNED_URL_REUSE_MS });

  async function sessionUserId(): Promise<string> {
    const { data, error } = await client.auth.getSession();
    if (error) throw mapError(error);
    const id = data.session?.user.id;
    if (!id) throw new Error('forbidden');
    return id;
  }

  async function fetchProfile(id: string): Promise<User | null> {
    const row = await run<ProfileRow | null>(
      client.from('profiles').select('id, name, role, lang').eq('id', id).maybeSingle());
    return row ? userFromRow(row) : null;
  }

  async function fetchReceipt(id: string): Promise<Receipt> {
    const row = await run<ReceiptRow | null>(
      client.from('receipts').select(RECEIPT_SELECT).eq('id', requireId(id)).maybeSingle());
    if (!row) throw notFound();
    return receiptFromRow(row);
  }

  /** Uploads one file; true when it was uploaded now, false when it already existed (a retry). */
  async function upload(path: string, file: File): Promise<boolean> {
    let res;
    try {
      res = await bucket().upload(path, file, { contentType: file.type || undefined, upsert: false });
    } catch (e) {
      throw mapError(e);
    }
    if (!res.error) return true;
    const e = res.error as { code?: string; statusCode?: string | number; status?: number };
    if (e.code === 'ResourceAlreadyExists' || String(e.statusCode) === '409' || e.status === 409) return false;
    throw mapError(res.error);
  }

  /** Best effort: a failure here must not hide the original error. */
  async function removeFiles(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    try { await bucket().remove(paths); } catch { /* leave it; nothing references the files */ }
  }

  async function saveNamed<Row extends { id: string }, T>(
    table: string, row: Row, fromRow: (r: Row) => T,
  ): Promise<T> {
    return fromRow(await run<Row>(client.from(table).upsert(row).select().single()));
  }

  const repo: Repo = {
    async currentUser() {
      const { data, error } = await client.auth.getSession();
      if (error) throw mapError(error);
      const id = data.session?.user.id;
      return id ? fetchProfile(id) : null;
    },

    async signIn(email, password) {
      let res;
      try {
        res = await client.auth.signInWithPassword({ email, password });
      } catch (e) {
        throw mapError(e);
      }
      if (res.error) {
        const status = (res.error as { status?: number }).status;
        // 400/401/422: the server understood the request and refused the credentials.
        throw status === 400 || status === 401 || status === 422 ? new Error('invalid') : mapError(res.error);
      }
      // An account without a profile row is not a user of this app.
      if (!(await fetchProfile(res.data.user.id))) {
        await client.auth.signOut();
        throw new Error('forbidden');
      }
    },

    async signOut() {
      urls.clear();
      const { error } = await client.auth.signOut();
      if (error) throw mapError(error);
    },

    async setLang(lang: Lang) {
      const id = await sessionUserId();
      const rows = await run<{ id: string }[]>(client.from('profiles').update({ lang }).eq('id', id).select('id'));
      if (rows.length === 0) throw new Error('forbidden');
    },

    async listUsers() {
      const rows = await run<{ id: string; name: string }[]>(client.rpc('list_users'));
      return rows.map((r) => ({ id: r.id, name: r.name }));
    },

    async listPayers() {
      return (await run<PayerRow[]>(client.from('payers').select('*').order('ord'))).map(payerFromRow);
    },
    async savePayer(p) {
      return saveNamed<PayerRow, Payer>('payers', { id: p.id ?? newUuid(), name: p.name, active: p.active }, payerFromRow);
    },
    async listProperties() {
      return (await run<PropertyRow[]>(client.from('properties').select('*').order('ord'))).map(propertyFromRow);
    },
    async saveProperty(p) {
      return saveNamed<PropertyRow, Property>('properties',
        { id: p.id ?? newUuid(), name: p.name, address: p.address, active: p.active }, propertyFromRow);
    },
    async listCategories() {
      return (await run<CategoryRow[]>(client.from('categories').select('*').order('sort'))).map(categoryFromRow);
    },
    async saveCategory(c) {
      if (!c.nameDe.trim() || !c.nameRu.trim()) throw new Error('invalid');
      return saveNamed<CategoryRow, Category>('categories', categoryToRow({ ...c, id: c.id ?? newUuid() }), categoryFromRow);
    },
    async listTaxRates() {
      const rows = await run<{ rate: number | string }[]>(client.from('tax_rates').select('rate').order('rate', { ascending: false }));
      return rows.map((r) => Number(r.rate));
    },
    async saveTaxRates(rates) {
      await run(client.rpc('save_tax_rates', { rates }));
    },

    async listReceipts(f: ReceiptFilter = {}) {
      const rows: ReceiptRow[] = [];
      for (let from = 0; ; from += PAGE) {
        let q = client.from('receipts').select(RECEIPT_SELECT).is('deleted_at', null);
        if (f.propertyId) q = q.eq('property_id', f.propertyId);
        if (f.payerId) q = q.eq('payer_id', f.payerId);
        if (f.status) q = q.eq('status', f.status);
        if (f.from) q = q.gte('payment_date', f.from);
        if (f.to) q = q.lte('payment_date', f.to);
        const page = await run<ReceiptRow[]>(q.order('seq_no').range(from, from + PAGE - 1));
        rows.push(...page);
        if (page.length < PAGE) break;
      }
      // Category and text are matched here, with the same rules as the in-memory repo.
      return rows.map(receiptFromRow)
        .filter((r) => !f.categoryId || r.lines.some((l) => l.categoryId === f.categoryId))
        .filter((r) => !f.text || matchesText(r, f.text));
    },
    getReceipt: fetchReceipt,

    async createReceipt(input, files, clientKey) {
      if (!isUuid(clientKey)) throw new Error('invalid');
      const id = clientKey.toLowerCase();
      const uploaded: string[] = [];
      const refs: { path: string; mime: string; name: string }[] = [];
      try {
        for (const [i, file] of files.entries()) {
          const path = receiptFilePath(id, i + 1, file.name);
          if (await upload(path, file)) uploaded.push(path);
          refs.push({ path, mime: file.type, name: file.name });
        }
        await run(client.rpc('create_receipt', {
          payload: createReceiptPayload(input, id, refs), client_key: clientKey,
        }));
      } catch (e) {
        // Remove what this call uploaded, unless the server may have kept the receipt (lost answer).
        if (refused(e)) await removeFiles(uploaded);
        throw e;
      }
      return fetchReceipt(id);
    },

    async updateReceipt(id, input) {
      await run(client.rpc('update_receipt', { id: requireId(id), payload: receiptPayload(input) }));
      return fetchReceipt(id);
    },

    async setChecked(id, checked) {
      await run(client.rpc('set_checked', { id: requireId(id), checked }));
      return fetchReceipt(id);
    },

    async deleteReceipt(id) {
      await run(client.rpc('delete_receipt', { id: requireId(id) }));
    },

    async auditLog(receiptId): Promise<AuditEntry[]> {
      const rows = await run<AuditRow[]>(
        client.from('audit_log').select('at, user_id, action, changes').eq('receipt_id', requireId(receiptId)).order('id'));
      return rows.map(auditFromRow);
    },

    fileUrl: (path) => urls.get(path),
    async fileBlob(path) {
      return run<Blob>(bucket().download(path));
    },

    async listDocs(propertyId) {
      const rows = await run<DocRow[]>(
        client.from('documents').select('*').eq('property_id', requireId(propertyId)).order('created_at'));
      return rows.map(docFromRow);
    },

    async saveDoc(d, file): Promise<Doc> {
      const id = newUuid();
      const path = documentFilePath(id, file.name);
      await upload(path, file);
      try {
        const row = docToRow(id, d, { path, mime: file.type, name: file.name });
        return docFromRow(await run<DocRow>(client.from('documents').insert(row).select().single()));
      } catch (e) {
        if (refused(e)) await removeFiles([path]);
        throw e;
      }
    },

    async deleteDoc(id) {
      const path = await run<string>(client.rpc('delete_doc', { id: requireId(id) }));
      if (path) await removeFiles([path]);
    },
  };
  return repo;
}
