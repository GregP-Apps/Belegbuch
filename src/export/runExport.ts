import type { Repo } from '../data/repo';
import { buildExportRows, type ExportContext } from '../domain/exportRows';
import { localIsoDate } from '../domain/localDate';
import { computeStats } from '../domain/stats';
import type { Receipt, ReceiptFilter } from '../domain/types';
import { downloadBlob } from './download';
import { buildWorkbook, type MissingFiles } from './workbook';
import { buildZip, collectFiles, exportBaseName } from './zip';

export interface ExportRequest {
  repo: Repo;
  /** Exactly the receipts shown in the list. */
  receipts: Receipt[];
  filter: ReceiptFilter;
  ctx: Pick<ExportContext, 'payers' | 'properties' | 'categories' | 'lang'>;
  onProgress?: (done: number, total: number) => void;
}


async function workbookFor(req: ExportRequest, skipFileIds?: ReadonlySet<string>, missing?: MissingFiles[]) {
  const ctx = { ...req.ctx, skipFileIds };
  const rows = buildExportRows(req.receipts, ctx);
  const opts = { onlyChecked: false };
  const stats = computeStats(req.receipts, { basis: 'gross', ...opts });
  const netStats = computeStats(req.receipts, { basis: 'net', ...opts });
  return buildWorkbook(rows, stats, ctx, req.ctx.lang, { netStats, missingFiles: missing });
}

const baseName = (req: ExportRequest) => exportBaseName(req.filter, req.receipts.map((r) => r.paymentDate), localIsoDate());

/** Downloads the workbook. Resolves with the receipts whose files are missing (always empty here). */
export async function exportExcel(req: ExportRequest): Promise<MissingFiles[]> {
  downloadBlob(await workbookFor(req), `${baseName(req)}.xlsx`);
  return [];
}

/** Downloads workbook plus all files; resolves with receipts whose files could not be fetched. */
export async function exportZip(req: ExportRequest): Promise<MissingFiles[]> {
  const { files, missing } = await collectFiles(req.repo, req.receipts, req.onProgress ?? (() => {}));
  const skip = new Set(missing.flatMap((m) => m.fileIds));
  const name = `${baseName(req)}.xlsx`;
  const workbook = await workbookFor(req, skip, missing);
  downloadBlob(await buildZip(workbook, files, name), `${baseName(req)}.zip`);
  return missing;
}
