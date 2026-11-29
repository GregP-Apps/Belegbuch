import type {
  AuditEntry, Category, Doc, Lang, Payer, Property, Receipt, ReceiptFilter, ReceiptInput, User,
} from '../domain/types';

/** Data access boundary. Errors: Error('forbidden' | 'invalid' | 'not_found'). */
export interface Repo {
  currentUser(): Promise<User | null>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  setLang(lang: Lang): Promise<void>;
  /** All user accounts (id and display name only); any signed-in user may read it. */
  listUsers(): Promise<{ id: string; name: string }[]>;
  listPayers(): Promise<Payer[]>;
  savePayer(p: Omit<Payer, 'id'> & { id?: string }): Promise<Payer>;
  listProperties(): Promise<Property[]>;
  saveProperty(p: Omit<Property, 'id'> & { id?: string }): Promise<Property>;
  listCategories(): Promise<Category[]>;
  saveCategory(c: Omit<Category, 'id'> & { id?: string }): Promise<Category>;
  listTaxRates(): Promise<number[]>;
  saveTaxRates(r: number[]): Promise<void>;
  /** Excludes deleted receipts; includes drafts unless filtered by status. */
  listReceipts(f?: ReceiptFilter): Promise<Receipt[]>;
  getReceipt(id: string): Promise<Receipt>;
  /** `clientKey` is a UUID made once per form; repeating it returns the same receipt. */
  createReceipt(input: ReceiptInput, files: File[], clientKey: string): Promise<Receipt>;
  updateReceipt(id: string, input: ReceiptInput): Promise<Receipt>;
  setChecked(id: string, checked: boolean): Promise<Receipt>;
  deleteReceipt(id: string): Promise<void>;
  auditLog(receiptId: string): Promise<AuditEntry[]>;
  fileUrl(path: string): Promise<string>;
  fileBlob(path: string): Promise<Blob>;
  listDocs(propertyId: string): Promise<Doc[]>;
  saveDoc(d: Omit<Doc, 'id' | 'file'>, file: File): Promise<Doc>;
  deleteDoc(id: string): Promise<void>;
}
