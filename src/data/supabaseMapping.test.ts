import { describe, expect, test } from 'vitest';
import type { ReceiptInput } from '../domain/types';
import {
  auditFromRow, categoryFromRow, categoryToRow, createReceiptPayload, docFromRow, docToRow, receiptFromRow,
  receiptPayload, type ReceiptRow,
} from './supabaseMapping';

const input: ReceiptInput = {
  supplier: 'Baumarkt', invoiceDate: '2026-03-01', invoiceNo: 'R-1', propertyId: 'p1', payerId: 'q1',
  paymentDate: '2026-03-02', paymentMethod: 'card', note: 'n', status: 'unchecked',
  lines: [
    { netCents: 10000, taxRate: 20, taxCents: 2000, grossCents: 12000, categoryId: 'c1' },
    { netCents: 500, taxRate: 10, taxCents: 50, grossCents: 550, categoryId: 'c2', label: 'Schrauben' },
  ],
};

describe('payload mapping (camelCase -> snake_case)', () => {
  test('receiptPayload', () => {
    expect(receiptPayload(input)).toEqual({
      supplier: 'Baumarkt', invoice_date: '2026-03-01', invoice_no: 'R-1', property_id: 'p1', payer_id: 'q1',
      payment_date: '2026-03-02', payment_method: 'card', note: 'n', status: 'unchecked',
      lines: [
        { net_cents: 10000, tax_rate: 20, tax_cents: 2000, gross_cents: 12000, category_id: 'c1', label: '' },
        { net_cents: 500, tax_rate: 10, tax_cents: 50, gross_cents: 550, category_id: 'c2', label: 'Schrauben' },
      ],
    });
  });

  test('empty ids and dates of a draft become null', () => {
    const p = receiptPayload({ ...input, status: 'draft', propertyId: '', payerId: '', invoiceDate: '', paymentDate: '', lines: [] });
    expect(p).toMatchObject({ property_id: null, payer_id: null, invoice_date: null, payment_date: null, lines: [] });
  });

  test('a draft line without category is sent as category_id null', () => {
    const p = receiptPayload({ ...input, status: 'draft', lines: [{ ...input.lines[0], categoryId: '' }] });
    expect((p.lines as { category_id: unknown }[])[0].category_id).toBeNull();
  });

  test('createReceiptPayload adds the client id and the uploaded files', () => {
    const files = [{ path: 'receipts/r/1.jpg', mime: 'image/jpeg', name: 'a.jpg' }];
    expect(createReceiptPayload(input, 'r', files)).toMatchObject({ id: 'r', files, supplier: 'Baumarkt' });
  });
});

describe('row mapping (snake_case -> camelCase)', () => {
  const row: ReceiptRow = {
    id: 'r', seq_no: 7, supplier: 'S', invoice_date: '2026-03-01', invoice_no: 'N', property_id: 'p', payer_id: 'q',
    payment_date: null, payment_method: '', note: '', status: 'draft',
    created_by: 'u1', created_at: '2026-03-05T10:00:00+00:00', updated_by: 'u2', updated_at: '2026-03-06T10:00:00+00:00',
    deleted_at: null,
    receipt_lines: [
      { pos: 2, net_cents: 5, tax_rate: '10.00', tax_cents: 0, gross_cents: 5, category_id: 'c2', label: 'zweite' },
      { pos: 1, net_cents: 1, tax_rate: 20, tax_cents: 0, gross_cents: 1, category_id: 'c1', label: '' },
    ],
    receipt_files: [
      { pos: 2, id: 'f2', path: 'receipts/r/2.pdf', mime: 'application/pdf', name: 'b.pdf' },
      { pos: 1, id: 'f1', path: 'receipts/r/1.jpg', mime: 'image/jpeg', name: 'a.jpg' },
    ],
  };

  test('receiptFromRow orders lines and files by position and uses empty strings for null', () => {
    const r = receiptFromRow(row);
    expect(r).toMatchObject({
      id: 'r', seqNo: 7, paymentDate: '', paymentMethod: '', createdBy: 'u1', updatedBy: 'u2', deletedAt: null,
    });
    expect(r.lines).toEqual([
      { netCents: 1, taxRate: 20, taxCents: 0, grossCents: 1, categoryId: 'c1' },
      { netCents: 5, taxRate: 10, taxCents: 0, grossCents: 5, categoryId: 'c2', label: 'zweite' },
    ]);
    expect(r.files.map((f) => f.path)).toEqual(['receipts/r/1.jpg', 'receipts/r/2.pdf']);
  });

  test('a draft without property, payer and lines', () => {
    const r = receiptFromRow({ ...row, property_id: null, payer_id: null, invoice_date: null, receipt_lines: null, receipt_files: undefined });
    expect(r).toMatchObject({ propertyId: '', payerId: '', invoiceDate: '', lines: [], files: [] });
  });

  test('a line without category (draft) maps to categoryId ""', () => {
    const r = receiptFromRow({ ...row, receipt_lines: [{ pos: 1, net_cents: 1, tax_rate: 20, tax_cents: 0, gross_cents: 1, category_id: null, label: '' }] });
    expect(r.lines).toEqual([{ netCents: 1, taxRate: 20, taxCents: 0, grossCents: 1, categoryId: '' }]);
  });

  test('categories round-trip', () => {
    const c = { id: 'c', nameDe: 'De', nameRu: 'Ru', bookingClass: 'x', active: false, sort: 3 };
    expect(categoryFromRow(categoryToRow(c))).toEqual(c);
    expect(categoryToRow(c)).toEqual({ id: 'c', name_de: 'De', name_ru: 'Ru', booking_class: 'x', active: false, sort: 3 });
  });

  test('documents', () => {
    const d = { propertyId: 'p', title: 'T', kind: 'lease' as const, date: '', note: '' };
    const row = docToRow('d1', d, { path: 'documents/d1.pdf', mime: 'application/pdf', name: 'v.pdf' });
    expect(row).toMatchObject({ id: 'd1', property_id: 'p', doc_date: null, file_path: 'documents/d1.pdf' });
    expect(docFromRow(row)).toEqual({
      ...d, id: 'd1', file: { id: 'd1', path: 'documents/d1.pdf', mime: 'application/pdf', name: 'v.pdf' },
    });
  });

  test('audit entries', () => {
    expect(auditFromRow({ at: 't', user_id: 'u', action: 'update', changes: { supplier: ['A', 'B'] } }))
      .toEqual({ at: 't', userId: 'u', action: 'update', changes: { supplier: ['A', 'B'] } });
    expect(auditFromRow({ at: 't', user_id: null, action: 'create', changes: null }).changes).toEqual({});
  });
});
