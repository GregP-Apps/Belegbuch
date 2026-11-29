import { beforeEach, describe, expect, it, vi } from 'vitest';

const recognizeMock = vi.fn(async () => ({ data: { text: 'OCR TEXT\n' } }));
const terminateMock = vi.fn(async () => undefined);
const createWorker = vi.fn(async (..._args: unknown[]) => ({
  recognize: recognizeMock,
  terminate: terminateMock,
}));
vi.mock('tesseract.js', () => ({ createWorker: (...a: unknown[]) => createWorker(...a) }));

import { disposeRecognizer, hasUsableTextLayer, recognize, WORKER_OPTIONS } from './recognize';

const image = new Blob(['x'], { type: 'image/jpeg' });

beforeEach(async () => {
  await disposeRecognizer();
  createWorker.mockClear();
  recognizeMock.mockClear();
  terminateMock.mockClear();
});

describe('recognize', () => {
  it('uses an existing text layer without starting the worker', async () => {
    const text = 'Rechnung Nr. 4711 Summe 12,00';
    expect(await recognize({ text, image })).toBe(text);
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('falls back to OCR when the text layer is too short', async () => {
    expect(await recognize({ text: 'kurz', image })).toBe('OCR TEXT');
    expect(createWorker).toHaveBeenCalledTimes(1);
  });

  it('runs OCR for a plain image and reuses a single worker', async () => {
    await recognize(image);
    await recognize(image);
    expect(createWorker).toHaveBeenCalledTimes(1);
    expect(recognizeMock).toHaveBeenCalledTimes(2);
  });

  it('terminates the worker on dispose and creates a new one afterwards', async () => {
    await recognize(image);
    await disposeRecognizer();
    expect(terminateMock).toHaveBeenCalledTimes(1);
    await recognize(image);
    expect(createWorker).toHaveBeenCalledTimes(2);
  });

  it('creates the worker with German and local paths only', async () => {
    await recognize(image);
    expect(createWorker.mock.calls[0][0]).toBe('deu');
    expect(createWorker.mock.calls[0][2]).toEqual(WORKER_OPTIONS);
  });
});

describe('hasUsableTextLayer', () => {
  it('requires at least 20 non-blank characters', () => {
    expect(hasUsableTextLayer('Rechnung Nr. 4711 Summe 12,00')).toBe(true);
    expect(hasUsableTextLayer('   short   ')).toBe(false);
    expect(hasUsableTextLayer('')).toBe(false);
  });
});

describe('worker configuration', () => {
  it('points only at paths below /tesseract/ and never at http', () => {
    for (const key of ['workerPath', 'corePath', 'langPath'] as const) {
      expect(WORKER_OPTIONS[key]).toMatch(/^\/tesseract\//);
      expect(WORKER_OPTIONS[key]).not.toMatch(/http/);
    }
  });
});
