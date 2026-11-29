import { describe, expect, test } from 'vitest';
import { documentFilePath, fileExt, receiptFilePath } from './storagePaths';

describe('storage paths', () => {
  test('receipt files: receipts/<id>/<n>.<ext>', () => {
    expect(receiptFilePath('abc', 1, 'Foto.JPG')).toBe('receipts/abc/1.jpg');
    expect(receiptFilePath('abc', 12, 'rechnung.final.pdf')).toBe('receipts/abc/12.pdf');
  });
  test('documents: documents/<id>.<ext>', () => {
    expect(documentFilePath('d1', 'Mietvertrag.PDF')).toBe('documents/d1.pdf');
  });
  test('no or odd extension falls back to bin; nothing from the name leaks into the path', () => {
    expect(fileExt('README')).toBe('bin');
    expect(fileExt('a.b c')).toBe('bin');
    expect(fileExt('x/../../evil.jp g')).toBe('bin');
    expect(receiptFilePath('abc', 1, '../../x.png')).toBe('receipts/abc/1.png');
  });
});
