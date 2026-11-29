import type { Repo } from '../data/repo';
import { exportFileName } from '../domain/exportRows';
import type { Receipt, ReceiptFilter } from '../domain/types';
import type { MissingFiles } from './workbook';

export interface CollectedFiles {
  files: { name: string; blob: Blob }[];
  missing: (MissingFiles & { fileIds: string[] })[];
}

/**
 * Fetches the receipt files one at a time (never all at once) and reports
 * progress. A file that cannot be fetched is recorded in `missing`; the export goes on.
 */
export async function collectFiles(
  repo: Repo, receipts: Receipt[], onProgress: (done: number, total: number) => void,
): Promise<CollectedFiles> {
  const sorted = [...receipts].sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.seqNo - b.seqNo);
  const total = sorted.reduce((n, r) => n + r.files.length, 0);
  const files: CollectedFiles['files'] = [];
  const missing: CollectedFiles['missing'] = [];
  let done = 0;
  onProgress(0, total);
  for (const r of sorted) {
    const gone: MissingFiles & { fileIds: string[] } = { seqNo: r.seqNo, supplier: r.supplier, fileNames: [], fileIds: [] };
    for (const [i, f] of r.files.entries()) {
      const name = exportFileName(r, f, i + 1);
      try {
        files.push({ name, blob: await repo.fileBlob(f.path) });
      } catch {
        gone.fileNames.push(name);
        gone.fileIds.push(f.id);
      }
      onProgress(++done, total);
    }
    if (gone.fileNames.length > 0) missing.push(gone);
  }
  return { files, missing };
}

/** Workbook at the top level, receipt files under `belege/`. */
export async function buildZip(workbook: Blob, files: { name: string; blob: Blob }[], workbookName: string): Promise<Blob> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file(workbookName, workbook);
  for (const f of files) zip.file(`belege/${f.name}`, f.blob);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

/** "Belegbuch_<from>_<to or export date>" without extension. */
export function exportBaseName(filter: ReceiptFilter, paymentDates: string[], today: string): string {
  const from = filter.from ?? ([...paymentDates].sort()[0] || today);
  return `Belegbuch_${from}_${filter.to ?? today}`;
}
