import { createWorker, type Worker } from 'tesseract.js';
import { publicUrl } from '../basePath';

const MIN_TEXT_LAYER_CHARS = 20;

/** All assets are served by the app itself; receipt images never leave the device. */
export const WORKER_OPTIONS = {
  workerPath: publicUrl(import.meta.env.BASE_URL, 'tesseract/worker.min.js'),
  corePath: publicUrl(import.meta.env.BASE_URL, 'tesseract/'),
  langPath: publicUrl(import.meta.env.BASE_URL, 'tesseract/'),
} as const;

let workerPromise: Promise<Worker> | null = null;

function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = createWorker('deu', 1, { ...WORKER_OPTIONS }).catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

export async function disposeRecognizer(): Promise<void> {
  const pending = workerPromise;
  workerPromise = null;
  if (pending) await (await pending).terminate();
}

export function hasUsableTextLayer(text: string): boolean {
  return text.trim().length >= MIN_TEXT_LAYER_CHARS;
}

/** Uses an embedded text layer when present, otherwise recognizes the image on-device. */
export async function recognize(input: Blob | { text: string; image: Blob }): Promise<string> {
  if (!(input instanceof Blob)) {
    if (hasUsableTextLayer(input.text)) return input.text;
    return ocr(input.image);
  }
  return ocr(input);
}

async function ocr(image: Blob): Promise<string> {
  const worker = await getWorker();
  const { data } = await worker.recognize(image);
  return data.text.trim();
}
