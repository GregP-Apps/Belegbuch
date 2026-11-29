import { describe, expect, test } from 'vitest';
import type { Repo } from './repo';
import type { ReceiptInput } from '../domain/types';

/** Three sessions on the same data: admin Anna, member Viktor, and nobody signed in. */
export interface RepoSessions {
  admin: Repo;
  member: Repo;
  signedOut: Repo;
}

export interface RepoHarness {
  /** Sessions that share one data set. May return fresh data each call, or the same sessions. */
  open(): Promise<RepoSessions>;
  /** Credentials `signIn` accepts for Anna, and credentials it must reject. */
  adminLogin: { email: string; password: string };
  wrongLogin: { email: string; password: string };
}

const uuid = () => globalThis.crypto.randomUUID();
/** Unique marker so a test finds its own receipts even on a database that already holds data. */
const marker = () => uuid().replace(/-/g, '').slice(0, 12);
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const file = (name = 'a.jpg') => new File(['x'], name, { type: 'image/jpeg' });
const line = (categoryId: string, n = 1) => (
  { netCents: n, taxRate: 0, taxCents: 0, grossCents: n, categoryId });

/** Ids of the seed data, looked up by name so any implementation can use its own id format. */
async function refs(r: Repo) {
  const props = await r.listProperties();
  const payers = await r.listPayers();
  const cats = await r.listCategories();
  const byName = <T extends { id: string; name: string }>(list: T[], name: string) => {
    const hit = list.find((x) => x.name === name);
    if (!hit) throw new Error(`seed row missing: ${name}`);
    return hit.id;
  };
  return {
    stadt: byName(props, 'Stadtwohnung'),
    land: byName(props, 'Landhaus'),
    viktor: byName(payers, 'Viktor'),
    anna: byName(payers, 'Anna'),
    cat: (n: number) => cats[n - 1].id,
  };
}
type Refs = Awaited<ReturnType<typeof refs>>;

function inputFor(f: Refs, tag: string, over: Partial<ReceiptInput> = {}): ReceiptInput {
  return {
    supplier: 'A', invoiceDate: '2026-03-01', invoiceNo: tag,
    propertyId: f.stadt, payerId: f.viktor, paymentDate: '2026-03-02',
    paymentMethod: 'card', note: '', status: 'unchecked',
    lines: [{ netCents: 10000, taxRate: 20, taxCents: 2000, grossCents: 12000, categoryId: f.cat(1) }],
    ...over,
  };
}

/** Behaviour every `Repo` implementation must show; run it against each one. */
export function runRepoContract(name: string, getHarness: () => Promise<RepoHarness> | RepoHarness) {
  describe(`Repo contract: ${name}`, () => {
    async function setup() {
      const h = await getHarness();
      const s = await h.open();
      const f = await refs(s.admin);
      const tag = marker();
      return { h, ...s, f, tag, input: (over?: Partial<ReceiptInput>) => inputFor(f, tag, over) };
    }

    describe('seed data and sessions', () => {
      test('payers, properties, tax rates and ten categories', async () => {
        const { admin } = await setup();
        const payers = (await admin.listPayers()).map((p) => p.name);
        expect(payers.slice(0, 3)).toEqual(['Viktor', 'Anna', 'Bernd']);
        expect((await admin.listProperties()).map((p) => p.name).slice(0, 2)).toEqual([
          'Stadtwohnung', 'Landhaus',
        ]);
        expect(await admin.listTaxRates()).toEqual([20, 13, 10, 0]);
        const cats = await admin.listCategories();
        expect(cats.length).toBeGreaterThanOrEqual(10);
        expect(cats[0]).toMatchObject({ nameDe: 'Anschaffung', nameRu: 'Приобретение', bookingClass: '' });
        expect(cats[9]).toMatchObject({ nameDe: 'Sonstiges', nameRu: 'Прочее' });
      });

      test('signIn, currentUser and signOut', async () => {
        const { h, signedOut } = await setup();
        expect(await signedOut.currentUser()).toBeNull();
        await signedOut.signIn(h.adminLogin.email, h.adminLogin.password);
        expect(await signedOut.currentUser()).toMatchObject({ name: 'Anna', role: 'admin', lang: 'de' });
        await signedOut.signOut();
        expect(await signedOut.currentUser()).toBeNull();
        await expect(signedOut.signIn(h.wrongLogin.email, h.wrongLogin.password)).rejects.toThrow('invalid');
      });

      test('setLang changes the current user language', async () => {
        const { member } = await setup();
        const before = (await member.currentUser())!.lang;
        const other = before === 'ru' ? 'de' : 'ru';
        try {
          await member.setLang(other);
          expect((await member.currentUser())?.lang).toBe(other);
        } finally {
          await member.setLang(before);
        }
        expect((await member.currentUser())?.lang).toBe(before);
      });

      test('listUsers: signed-in users see id and name only, signed-out users nothing', async () => {
        const { member, signedOut } = await setup();
        const users = await member.listUsers();
        const me = (await member.currentUser())!;
        expect(users).toEqual(expect.arrayContaining([{ id: me.id, name: me.name }]));
        expect(users.map((u) => u.name)).toEqual(expect.arrayContaining(['Anna', 'Bernd', 'Viktor']));
        for (const u of users) expect(Object.keys(u).sort()).toEqual(['id', 'name']);
        await expect(signedOut.listUsers()).rejects.toThrow('forbidden');
      });

      test('signed out: creating a receipt is forbidden', async () => {
        const { signedOut, input } = await setup();
        await expect(signedOut.createReceipt(input(), [], uuid())).rejects.toThrow('forbidden');
      });
    });

    describe('receipts', () => {
      test('createReceipt assigns increasing seqNo and keeps the given status', async () => {
        const { admin, input } = await setup();
        const a = await admin.createReceipt(input(), [file()], uuid());
        const b = await admin.createReceipt(input({ status: 'draft' }), [], uuid());
        expect(Number.isInteger(a.seqNo)).toBe(true);
        expect(a.seqNo).toBeGreaterThanOrEqual(1);
        expect(b.seqNo).toBeGreaterThan(a.seqNo);
        expect(a.status).toBe('unchecked');
        expect(b.status).toBe('draft');
        expect(a.createdBy).toBe((await admin.currentUser())!.id);
        expect(a.files[0].path).toBe(`receipts/${a.id}/1.jpg`);
      });

      test('the same clientKey creates no second receipt', async () => {
        const { admin, input, tag } = await setup();
        const key = uuid();
        const a = await admin.createReceipt(input(), [file()], key);
        const b = await admin.createReceipt(input(), [file()], key);
        expect(b.id).toBe(a.id);
        expect(b.files).toHaveLength(1);
        expect(await admin.listReceipts({ text: tag })).toHaveLength(1);
      });

      test('member must not change or delete a checked receipt', async () => {
        const { admin, member, input } = await setup();
        const created = await admin.createReceipt(input(), [], uuid());
        await admin.setChecked(created.id, true);
        await expect(member.updateReceipt(created.id, input({ supplier: 'B' }))).rejects.toThrow('forbidden');
        await expect(member.deleteReceipt(created.id)).rejects.toThrow('forbidden');
        expect((await admin.getReceipt(created.id)).supplier).toBe('A');
      });

      test('member must not call setChecked', async () => {
        const { member, input } = await setup();
        const created = await member.createReceipt(input(), [], uuid());
        await expect(member.setChecked(created.id, true)).rejects.toThrow('forbidden');
        expect((await member.getReceipt(created.id)).status).toBe('unchecked');
      });

      test('member must not set status checked through create or update', async () => {
        const { member, input } = await setup();
        await expect(member.createReceipt(input({ status: 'checked' }), [], uuid())).rejects.toThrow('invalid');
        const own = await member.createReceipt(input(), [], uuid());
        await expect(member.updateReceipt(own.id, input({ status: 'checked' }))).rejects.toThrow('invalid');
        expect((await member.getReceipt(own.id)).status).toBe('unchecked');
      });

      test('member changes own unchecked receipt but not a foreign one', async () => {
        const { admin, member, input } = await setup();
        const foreign = await admin.createReceipt(input(), [], uuid());
        const own = await member.createReceipt(input(), [], uuid());
        await expect(member.updateReceipt(foreign.id, input({ supplier: 'B' }))).rejects.toThrow('forbidden');
        await expect(member.deleteReceipt(foreign.id)).rejects.toThrow('forbidden');
        const upd = await member.updateReceipt(own.id, input({ supplier: 'B' }));
        expect(upd.supplier).toBe('B');
        expect(upd.updatedBy).toBe((await member.currentUser())!.id);
        expect(upd.createdBy).toBe((await member.currentUser())!.id);
      });

      test('admin may change a checked receipt, and it stays checked', async () => {
        const { admin, input } = await setup();
        const c = await admin.createReceipt(input(), [], uuid());
        await admin.setChecked(c.id, true);
        const upd = await admin.updateReceipt(c.id, input({ supplier: 'B', status: 'checked' }));
        expect(upd.supplier).toBe('B');
        expect(upd.status).toBe('checked');
      });

      test('a checked receipt stays valid: update to draft with empty required fields is invalid', async () => {
        const { admin, input } = await setup();
        const c = await admin.createReceipt(input(), [], uuid());
        await admin.setChecked(c.id, true);
        await expect(admin.updateReceipt(c.id, input({ status: 'draft', propertyId: '', lines: [] })))
          .rejects.toThrow('invalid');
        expect((await admin.getReceipt(c.id)).status).toBe('checked');
        expect((await admin.getReceipt(c.id)).lines).toHaveLength(1);
      });

      test('only a draft stays a draft: unchecked or checked receipts cannot become drafts again', async () => {
        const { admin, member, input } = await setup();
        const own = await member.createReceipt(input(), [], uuid());
        await expect(member.updateReceipt(own.id, input({ status: 'draft' }))).rejects.toThrow('invalid');
        await expect(admin.updateReceipt(own.id, input({ status: 'draft' }))).rejects.toThrow('invalid');
        expect((await admin.getReceipt(own.id)).status).toBe('unchecked');
        await admin.setChecked(own.id, true);
        await expect(admin.updateReceipt(own.id, input({ status: 'draft' }))).rejects.toThrow('invalid');
        expect((await admin.getReceipt(own.id)).status).toBe('checked');
        const d = await member.createReceipt(input({ status: 'draft', propertyId: '' }), [], uuid());
        const still = await member.updateReceipt(d.id, input({ status: 'draft', supplier: 'B', propertyId: '' }));
        expect(still).toMatchObject({ status: 'draft', supplier: 'B' });
      });

      test('deleteReceipt hides from listReceipts, keeps getReceipt and writes audit "delete"', async () => {
        const { admin, input, tag } = await setup();
        const c = await admin.createReceipt(input(), [], uuid());
        await admin.deleteReceipt(c.id);
        expect(await admin.listReceipts({ text: tag })).toHaveLength(0);
        expect((await admin.auditLog(c.id)).map((e) => e.action)).toEqual(['create', 'delete']);
        const kept = await admin.getReceipt(c.id);
        expect(kept.deletedAt).toBeTruthy();
        await expect(admin.updateReceipt(c.id, input({ supplier: 'B' }))).rejects.toThrow('not_found');
        await expect(admin.deleteReceipt(c.id)).rejects.toThrow('not_found');
        await expect(admin.setChecked(c.id, true)).rejects.toThrow('not_found');
      });

      test('updateReceipt writes audit entries with old and new values and one "lines" entry', async () => {
        const { admin, f, input } = await setup();
        const c = await admin.createReceipt(input({ supplier: 'A' }), [], uuid());
        await admin.updateReceipt(c.id, input({ supplier: 'B' }));
        const entry = (await admin.auditLog(c.id)).find((e) => e.action === 'update')!;
        expect(entry.changes.supplier).toEqual(['A', 'B']);
        expect(Object.keys(entry.changes)).toEqual(['supplier']);
        expect(entry.userId).toBe((await admin.currentUser())!.id);
        await admin.updateReceipt(c.id, input({ supplier: 'B', lines: [line(f.cat(2))] }));
        const last = (await admin.auditLog(c.id)).filter((e) => e.action === 'update')[1];
        expect(Object.keys(last.changes)).toEqual(['lines']);
        expect((await admin.getReceipt(c.id)).lines).toEqual([line(f.cat(2))]);
      });

      test('setChecked writes audit check/uncheck and sets the status', async () => {
        const { admin, input } = await setup();
        const c = await admin.createReceipt(input(), [], uuid());
        expect((await admin.setChecked(c.id, true)).status).toBe('checked');
        expect((await admin.setChecked(c.id, false)).status).toBe('unchecked');
        expect((await admin.auditLog(c.id)).map((e) => e.action)).toEqual(['create', 'check', 'uncheck']);
      });

      test('setChecked on a draft is invalid', async () => {
        const { admin, input } = await setup();
        const d = await admin.createReceipt(input({ status: 'draft' }), [], uuid());
        await expect(admin.setChecked(d.id, true)).rejects.toThrow('invalid');
      });

      test('a draft may have empty property, payer, date and lines; other statuses may not', async () => {
        const { admin, input } = await setup();
        const d = await admin.createReceipt(
          input({ status: 'draft', propertyId: '', payerId: '', lines: [], invoiceDate: '' }), [], uuid());
        expect(d.status).toBe('draft');
        expect(d).toMatchObject({ propertyId: '', payerId: '', invoiceDate: '', lines: [] });
        await expect(admin.createReceipt(input({ propertyId: '' }), [], uuid())).rejects.toThrow('invalid');
        await expect(admin.createReceipt(input({ payerId: '' }), [], uuid())).rejects.toThrow('invalid');
        await expect(admin.createReceipt(input({ lines: [] }), [], uuid())).rejects.toThrow('invalid');
        await expect(admin.createReceipt(input({ invoiceDate: '' }), [], uuid())).rejects.toThrow('invalid');
        await expect(admin.createReceipt(input({ paymentDate: '' }), [], uuid())).rejects.toThrow('invalid');
        await expect(admin.updateReceipt(d.id, input({ status: 'unchecked', paymentDate: '' }))).rejects.toThrow('invalid');
        await expect(admin.updateReceipt(d.id, input({ status: 'unchecked', lines: [] }))).rejects.toThrow('invalid');
      });

      test('a draft with a line without category round-trips; confirming it without a category is invalid', async () => {
        const { admin, f, input } = await setup();
        const open = { netCents: 23867, taxRate: 20, taxCents: 4773, grossCents: 28640, categoryId: '' };
        const d = await admin.createReceipt(
          input({ status: 'draft', propertyId: '', payerId: '', lines: [open] }), [], uuid());
        expect(d.lines).toEqual([open]);
        expect((await admin.getReceipt(d.id)).lines).toEqual([open]);
        await expect(admin.updateReceipt(d.id, input({ status: 'unchecked', lines: [open] })))
          .rejects.toThrow('invalid');
        expect((await admin.getReceipt(d.id)).status).toBe('draft');
        await expect(admin.createReceipt(input({ lines: [open] }), [], uuid())).rejects.toThrow('invalid');
        const confirmed = await admin.updateReceipt(
          d.id, input({ status: 'unchecked', lines: [{ ...open, categoryId: f.cat(2) }] }));
        expect(confirmed.status).toBe('unchecked');
        expect(confirmed.lines[0].categoryId).toBe(f.cat(2));
      });

      test('a failed create leaves nothing behind', async () => {
        const { admin, input, tag } = await setup();
        await expect(admin.createReceipt(input({ lines: [] }), [file()], uuid())).rejects.toThrow('invalid');
        expect(await admin.listReceipts({ text: tag })).toHaveLength(0);
      });

      test('unknown id: not_found', async () => {
        const { admin } = await setup();
        await expect(admin.getReceipt(UNKNOWN_ID)).rejects.toThrow('not_found');
        await expect(admin.deleteReceipt(UNKNOWN_ID)).rejects.toThrow('not_found');
      });

      test('listReceipts without a status filter includes drafts', async () => {
        const { admin, input, tag } = await setup();
        await admin.createReceipt(input({ status: 'draft' }), [], uuid());
        await admin.createReceipt(input(), [], uuid());
        expect(await admin.listReceipts({ text: tag })).toHaveLength(2);
        expect(await admin.listReceipts({ text: tag, status: 'draft' })).toHaveLength(1);
      });

      test('text filter searches supplier, note and invoiceNo case-insensitively', async () => {
        const { admin, input, tag } = await setup();
        await admin.createReceipt(input({ supplier: `Baumarkt Müller ${tag}` }), [], uuid());
        await admin.createReceipt(input({ supplier: 'X', note: `Wasserhahn ${tag}` }), [], uuid());
        await admin.createReceipt(input({ supplier: 'Y', invoiceNo: `ABC-77 ${tag}` }), [], uuid());
        expect(await admin.listReceipts({ text: `müLLER ${tag}` })).toHaveLength(1);
        expect(await admin.listReceipts({ text: `WASSERHAHN ${tag}` })).toHaveLength(1);
        expect(await admin.listReceipts({ text: `abc-77 ${tag}` })).toHaveLength(1);
        expect(await admin.listReceipts({ text: `zzz ${tag}` })).toHaveLength(0);
      });

      test('from/to filter on paymentDate', async () => {
        const { admin, input, tag } = await setup();
        await admin.createReceipt(input({ invoiceDate: '2026-01-01', paymentDate: '2026-03-10' }), [], uuid());
        await admin.createReceipt(input({ invoiceDate: '2026-03-10', paymentDate: '2026-04-10' }), [], uuid());
        const t = { text: tag };
        expect(await admin.listReceipts({ ...t, from: '2026-03-01', to: '2026-03-31' })).toHaveLength(1);
        expect(await admin.listReceipts({ ...t, from: '2026-03-10', to: '2026-04-10' })).toHaveLength(2);
        expect(await admin.listReceipts({ ...t, from: '2026-04-11' })).toHaveLength(0);
      });

      test('filter by propertyId, payerId and categoryId', async () => {
        const { admin, f, input, tag } = await setup();
        await admin.createReceipt(input(), [], uuid());
        await admin.createReceipt(
          input({ propertyId: f.land, payerId: f.anna, lines: [line(f.cat(5))] }), [], uuid());
        const t = { text: tag };
        expect(await admin.listReceipts({ ...t, propertyId: f.land })).toHaveLength(1);
        expect(await admin.listReceipts({ ...t, payerId: f.viktor })).toHaveLength(1);
        expect(await admin.listReceipts({ ...t, categoryId: f.cat(5) })).toHaveLength(1);
      });
    });

    describe('settings and documents', () => {
      test('a category with receipts can be deactivated; the receipts stay', async () => {
        const { admin, input, tag } = await setup();
        await admin.createReceipt(input(), [], uuid());
        const cat = (await admin.listCategories())[0];
        try {
          const saved = await admin.saveCategory({ ...cat, active: false });
          expect(saved.active).toBe(false);
          expect((await admin.listCategories())[0].active).toBe(false);
          expect(await admin.listReceipts({ text: tag, categoryId: cat.id })).toHaveLength(1);
        } finally {
          await admin.saveCategory({ ...cat, active: true });
        }
      });

      test('a category needs a German and a Russian name', async () => {
        const { admin } = await setup();
        const cats = await admin.listCategories();
        const base = {
          nameDe: 'Neu', nameRu: 'Новое', bookingClass: '', active: true, sort: cats[cats.length - 1].sort + 1,
        };
        await expect(admin.saveCategory({ ...base, nameRu: ' ' })).rejects.toThrow('invalid');
        await expect(admin.saveCategory({ ...base, nameDe: '' })).rejects.toThrow('invalid');
        const ok = await admin.saveCategory(base);
        expect(ok.id).toBeTruthy();
        expect(await admin.listCategories()).toHaveLength(cats.length + 1);
      });

      test('member must not save settings', async () => {
        const { member } = await setup();
        await expect(member.savePayer({ name: 'X', active: true })).rejects.toThrow('forbidden');
        await expect(member.saveProperty({ name: 'X', address: '', active: true })).rejects.toThrow('forbidden');
        await expect(member.saveTaxRates([20])).rejects.toThrow('forbidden');
        await expect(member.saveCategory({ nameDe: 'a', nameRu: 'б', bookingClass: '', active: true, sort: 1 }))
          .rejects.toThrow('forbidden');
      });

      test('admin saves payer, property and tax rates', async () => {
        const { admin } = await setup();
        const p = await admin.savePayer({ name: `Neu ${marker()}`, active: true });
        expect((await admin.listPayers()).some((x) => x.id === p.id)).toBe(true);
        const renamed = await admin.savePayer({ ...p, active: false });
        expect(renamed).toMatchObject({ id: p.id, active: false });
        const pr = await admin.saveProperty({ name: `N ${marker()}`, address: 'a', active: true });
        expect((await admin.listProperties()).some((x) => x.id === pr.id)).toBe(true);
        const rates = await admin.listTaxRates();
        try {
          await admin.saveTaxRates([20, 10]);
          expect(await admin.listTaxRates()).toEqual([20, 10]);
        } finally {
          await admin.saveTaxRates(rates);
        }
        expect(await admin.listTaxRates()).toEqual(rates);
      });

      test('files: fileUrl and fileBlob return the stored file', async () => {
        const { admin, input } = await setup();
        const c = await admin.createReceipt(input(), [file('a.jpg'), file('b.pdf')], uuid());
        expect(c.files.map((x) => x.path)).toEqual([`receipts/${c.id}/1.jpg`, `receipts/${c.id}/2.pdf`]);
        expect(await (await admin.fileBlob(c.files[0].path)).text()).toBe('x');
        expect(typeof (await admin.fileUrl(c.files[0].path))).toBe('string');
        await expect(admin.fileBlob(`receipts/${UNKNOWN_ID}/1.jpg`)).rejects.toThrow('not_found');
      });

      test('files: signed-out users get no file', async () => {
        const { admin, signedOut, input } = await setup();
        const c = await admin.createReceipt(input(), [file()], uuid());
        await expect(signedOut.fileBlob(c.files[0].path)).rejects.toThrow();
        await expect(signedOut.fileUrl(c.files[0].path)).rejects.toThrow();
      });

      test('documents: anyone adds, only admin deletes', async () => {
        const { admin, member, f } = await setup();
        const before = (await member.listDocs(f.stadt)).length;
        const d = await member.saveDoc(
          { propertyId: f.stadt, title: 'Mietvertrag', kind: 'lease', date: '2026-01-01', note: '' },
          new File(['p'], 'v.pdf', { type: 'application/pdf' }));
        expect(d.file.path).toBe(`documents/${d.id}.pdf`);
        expect(await member.listDocs(f.stadt)).toHaveLength(before + 1);
        expect(await member.listDocs(f.land)).not.toContainEqual(expect.objectContaining({ id: d.id }));
        await expect(member.deleteDoc(d.id)).rejects.toThrow('forbidden');
        await admin.deleteDoc(d.id);
        expect(await admin.listDocs(f.stadt)).toHaveLength(before);
        await expect(admin.deleteDoc(d.id)).rejects.toThrow('not_found');
      });
    });
  });
}
