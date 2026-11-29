const THUMB_SIDE = 160;

/**
 * Object URL of a small preview. The caller revokes it. Where the browser cannot downscale, the original is
 * used only when `allowOriginal` (already small, e.g. rendered PDF pages); a full-size photo gives null.
 */
export async function thumbnailUrl(blob: Blob, allowOriginal = false): Promise<string | null> {
  if (typeof URL.createObjectURL !== 'function') return null;
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      const scale = Math.min(1, THUMB_SIDE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.7));
      if (small) return URL.createObjectURL(small);
    }
  } catch {
    // fall through: show the original
  }
  return allowOriginal ? URL.createObjectURL(blob) : null;
}
