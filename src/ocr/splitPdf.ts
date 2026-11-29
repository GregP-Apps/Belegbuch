import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { toJpeg } from './prepareImage';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

type Item = { str: string; x: number; y: number };

/** Joins text items into lines: top to bottom, then left to right. */
export function itemsToLines(items: Item[]): string {
  const sorted = [...items].filter((i) => i.str.trim() !== '').sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Item[][] = [];
  for (const item of sorted) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].y - item.y) <= 3) line.push(item);
    else lines.push([item]);
  }
  return lines
    .map((l) => l.sort((a, b) => a.x - b.x).map((i) => i.str.trim()).join(' '))
    .join('\n');
}

export async function splitPdf(file: File): Promise<{ page: number; text: string; image: Blob }[]> {
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy();
    throw new Error('invalid');
  }
  try {
    const pages: { page: number; text: string; image: Blob }[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const items = content.items.flatMap((i) =>
        'str' in i ? [{ str: i.str, x: i.transform[4], y: i.transform[5] }] : [],
      );
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2000 / Math.max(base.width, base.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      pages.push({ page: n, text: itemsToLines(items), image: await toJpeg(canvas, canvas.width, canvas.height) });
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
