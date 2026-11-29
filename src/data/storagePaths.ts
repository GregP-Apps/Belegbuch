/** Storage object paths inside the private bucket `files`. */
export const FILES_BUCKET = 'files';

/** Lower-case extension of a file name (letters and digits only), `bin` when there is none. */
export function fileExt(name: string): string {
  return (/\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1] ?? 'bin').toLowerCase();
}

/** `receipts/<receipt id>/<n>.<ext>`, n counting from 1. */
export function receiptFilePath(receiptId: string, n: number, fileName: string): string {
  return `receipts/${receiptId}/${n}.${fileExt(fileName)}`;
}

/** `documents/<document id>.<ext>`. */
export function documentFilePath(docId: string, fileName: string): string {
  return `documents/${docId}.${fileExt(fileName)}`;
}
