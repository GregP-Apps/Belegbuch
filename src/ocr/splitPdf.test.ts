import { describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {} }));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/worker.mjs' }));

import { itemsToLines } from './splitPdf';

describe('itemsToLines', () => {
  it('joins items into lines top to bottom, left to right', () => {
    const text = itemsToLines([
      { str: '12,00', x: 200, y: 700 },
      { str: 'Summe', x: 50, y: 700.5 },
      { str: 'Bäckerei Huber', x: 50, y: 780 },
    ]);
    expect(text).toBe('Bäckerei Huber\nSumme 12,00');
  });
  it('returns an empty string without text items', () => {
    expect(itemsToLines([{ str: ' ', x: 0, y: 0 }])).toBe('');
  });
});
