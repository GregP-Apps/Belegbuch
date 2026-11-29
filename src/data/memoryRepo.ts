import type {
  AuditEntry, Category, Doc, FileRef, Lang, Payer, Property, Receipt, ReceiptFilter,
  ReceiptInput, User,
} from '../domain/types';
import type { Repo } from './repo';

interface Store {
  users: User[];
  payers: Payer[];
  properties: Property[];
  categories: Category[];
  taxRates: number[];
  receipts: Receipt[];
  audit: Map<string, AuditEntry[]>;
  clientKeys: Map<string, string>;
  docs: Doc[];
  blobs: Map<string, File>;
  nextId: number;
}

export interface MemoryRepoOptions {
  users?: User[];
  /** User id signed in at start; '' or unknown id means signed out. Default: first admin. */
  signedInAs?: string;
  now?: () => string;
  /** Use the data of another memory repo (a second session on the same data). */
  shareWith?: Repo;
}

const stores = new WeakMap<Repo, Store>();

const SEED_USERS: User[] = [
  { id: 'u-anna', name: 'Anna', role: 'admin', lang: 'de' },
  { id: 'u-bernd', name: 'Bernd', role: 'admin', lang: 'de' },
  { id: 'u-viktor', name: 'Viktor', role: 'member', lang: 'ru' },
];

const SEED_CATEGORIES: [string, string][] = [
  ['Anschaffung', 'Приобретение'],
  ['Herstellung / Umbau', 'Строительство / перестройка'],
  ['Instandsetzung', 'Капитальный ремонт'],
  ['Instandhaltung', 'Текущий ремонт'],
  ['Möbel', 'Мебель'],
  ['Einrichtung und Geräte', 'Оборудование и техника'],
  ['Planung und Behörden', 'Проектирование и ведомства'],
  ['Laufende Kosten', 'Текущие расходы'],
  ['Finanzierung', 'Финансирование'],
  ['Sonstiges', 'Прочее'],
];

function seedStore(users: User[]): Store {
  return {
    users: users.map((u) => ({ ...u })),
    payers: [['viktor', 'Viktor'], ['anna', 'Anna'], ['bernd', 'Bernd']]
      .map(([k, name]) => ({ id: `payer-${k}`, name, active: true })),
    properties: [
      { id: 'prop-stadt', name: 'Stadtwohnung', address: '', active: true },
      { id: 'prop-land', name: 'Landhaus', address: '', active: true },
    ],
    categories: SEED_CATEGORIES.map(([nameDe, nameRu], i) => (
      { id: `cat-${i + 1}`, nameDe, nameRu, bookingClass: '', active: true, sort: i + 1 })),
    taxRates: [20, 13, 10, 0],
    receipts: [], audit: new Map(), clientKeys: new Map(), docs: [], blobs: new Map(), nextId: 1,
  };
}

const clone = <T,>(v: T): T => structuredClone(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const extOf = (name: string) => (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? 'bin').toLowerCase();

export function createMemoryRepo(opts: MemoryRepoOptions = {}): Repo {
  const store = (opts.shareWith && stores.get(opts.shareWith)) || seedStore(opts.users ?? SEED_USERS);
  const now = opts.now ?? (() => new Date().toISOString());
  let userId: string | null = opts.signedInAs === undefined
    ? (store.users.find((u) => u.role === 'admin')?.id ?? null)
    : opts.signedInAs;

  const me = (): User => {
    const u = store.users.find((x) => x.id === userId);
    if (!u) throw new Error('forbidden');
    return u;
  };
  const admin = (): User => {
    const u = me();
    if (u.role !== 'admin') throw new Error('forbidden');
    return u;
  };
  const newId = (prefix: string) => `${prefix}-${store.nextId++}`;
  const find = (id: string): Receipt => {
    const r = store.receipts.find((x) => x.id === id);
    if (!r) throw new Error('not_found');
    return r;
  };
  const findLive = (id: string): Receipt => {
    const r = find(id);
    if (r.deletedAt) throw new Error('not_found');
    return r;
  };
  const log = (id: string, action: AuditEntry['action'], changes: AuditEntry['changes'] = {}) => {
    const list = store.audit.get(id) ?? [];
    list.push({ at: now(), userId: me().id, action, changes });
    store.audit.set(id, list);
  };
  const canEdit = (u: User, r: Receipt) =>
    u.role === 'admin' || (r.createdBy === u.id && r.status !== 'checked');

  function validate(input: ReceiptInput) {
    if (input.status === 'draft') return;
    if (!input.propertyId || !input.payerId || !input.invoiceDate || !input.paymentDate || input.lines.length === 0
      || input.lines.some((l) => !l.categoryId)) {
      throw new Error('invalid');
    }
  }

  function saveNamed<T extends { id: string }>(list: T[], prefix: string, item: Omit<T, 'id'> & { id?: string }): T {
    admin();
    const existing = item.id ? list.find((x) => x.id === item.id) : undefined;
    if (existing) { Object.assign(existing, item); return clone(existing); }
    const created = { ...item, id: item.id ?? newId(prefix) } as T;
    list.push(created);
    return clone(created);
  }

  function matches(r: Receipt, f: ReceiptFilter): boolean {
    if (f.propertyId && r.propertyId !== f.propertyId) return false;
    if (f.payerId && r.payerId !== f.payerId) return false;
    if (f.status && r.status !== f.status) return false;
    if (f.categoryId && !r.lines.some((l) => l.categoryId === f.categoryId)) return false;
    if (f.from && r.paymentDate < f.from) return false;
    if (f.to && r.paymentDate > f.to) return false;
    if (f.text) {
      const t = f.text.toLowerCase();
      if (![r.supplier, r.note, r.invoiceNo].some((s) => s.toLowerCase().includes(t))) return false;
    }
    return true;
  }

  function storeFile(path: string, f: File): FileRef {
    store.blobs.set(path, f);
    return { id: newId('file'), path, mime: f.type, name: f.name };
  }

  const repo: Repo = {
    async currentUser() {
      const u = store.users.find((x) => x.id === userId);
      return u ? clone(u) : null;
    },
    async signIn(email) {
      const name = email.split('@')[0].toLowerCase();
      const u = store.users.find((x) => x.name.toLowerCase() === name);
      if (!u) throw new Error('invalid');
      userId = u.id;
    },
    async signOut() { userId = null; },
    async setLang(lang: Lang) { me().lang = lang; },
    async listUsers() {
      me();
      return store.users.map((u) => ({ id: u.id, name: u.name }));
    },

    async listPayers() { return clone(store.payers); },
    async savePayer(p) { return saveNamed(store.payers, 'payer', p); },
    async listProperties() { return clone(store.properties); },
    async saveProperty(p) { return saveNamed(store.properties, 'prop', p); },
    async listCategories() { return clone([...store.categories].sort((a, b) => a.sort - b.sort)); },
    async saveCategory(c) {
      admin();
      if (!c.nameDe.trim() || !c.nameRu.trim()) throw new Error('invalid');
      return saveNamed(store.categories, 'cat', c);
    },
    async listTaxRates() { return [...store.taxRates]; },
    async saveTaxRates(r) { admin(); store.taxRates = [...r]; },

    async listReceipts(f = {}) {
      return clone(store.receipts.filter((r) => !r.deletedAt && matches(r, f)));
    },
    async getReceipt(id) { return clone(find(id)); },

    async createReceipt(input, files, clientKey) {
      const u = me();
      const known = store.clientKeys.get(clientKey);
      if (known) return clone(find(known));
      if (input.status === 'checked') throw new Error('invalid');
      validate(input);
      const id = newId('r');
      const receipt: Receipt = {
        ...clone(input), id, seqNo: store.receipts.length + 1, files: [],
        createdBy: u.id, createdAt: now(), updatedBy: u.id, updatedAt: now(), deletedAt: null,
      };
      receipt.files = files.map((f, i) => storeFile(`receipts/${id}/${i + 1}.${extOf(f.name)}`, f));
      store.receipts.push(receipt);
      store.clientKeys.set(clientKey, id);
      log(id, 'create');
      return clone(receipt);
    },

    async updateReceipt(id, input) {
      const u = me();
      const r = findLive(id);
      if (!canEdit(u, r)) throw new Error('forbidden');
      // 'checked' only stays checked (setChecked changes it); 'draft' only stays a draft.
      if (input.status === 'checked' && r.status !== 'checked') throw new Error('invalid');
      if (input.status === 'draft' && r.status !== 'draft') throw new Error('invalid');
      const next = { ...clone(input), status: r.status === 'checked' ? 'checked' as const : input.status };
      validate(next);
      const changes: AuditEntry['changes'] = {};
      for (const key of Object.keys(next) as (keyof ReceiptInput)[]) {
        if (!same(r[key], next[key])) changes[key] = [clone(r[key]), clone(next[key])];
      }
      Object.assign(r, next, { updatedBy: u.id, updatedAt: now() });
      log(id, 'update', changes);
      return clone(r);
    },

    async setChecked(id, checked) {
      admin();
      const r = findLive(id);
      if (r.status === 'draft') throw new Error('invalid');
      r.status = checked ? 'checked' : 'unchecked';
      r.updatedBy = me().id;
      r.updatedAt = now();
      log(id, checked ? 'check' : 'uncheck');
      return clone(r);
    },

    async deleteReceipt(id) {
      const u = me();
      const r = findLive(id);
      if (!canEdit(u, r)) throw new Error('forbidden');
      r.deletedAt = now();
      log(id, 'delete');
    },

    async auditLog(receiptId) { return clone(store.audit.get(receiptId) ?? []); },

    async fileUrl(path) {
      me();
      const f = store.blobs.get(path);
      if (!f) throw new Error('not_found');
      return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f) : `memory://${path}`;
    },
    async fileBlob(path) {
      me();
      const f = store.blobs.get(path);
      if (!f) throw new Error('not_found');
      return f;
    },

    async listDocs(propertyId) { return clone(store.docs.filter((d) => d.propertyId === propertyId)); },
    async saveDoc(d, file) {
      me();
      const id = newId('doc');
      const doc: Doc = { ...clone(d), id, file: storeFile(`documents/${id}.${extOf(file.name)}`, file) };
      store.docs.push(doc);
      return clone(doc);
    },
    async deleteDoc(id) {
      admin();
      const i = store.docs.findIndex((d) => d.id === id);
      if (i < 0) throw new Error('not_found');
      store.blobs.delete(store.docs[i].file.path);
      store.docs.splice(i, 1);
    },
  };
  stores.set(repo, store);
  return repo;
}

