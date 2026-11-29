const MAX_SIDE = 2000;
const JPEG_QUALITY = 0.85;

/** Scales (w, h) down so the long side is at most `max`; never scales up. */
export function targetSize(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const longSide = Math.max(w, h);
  if (longSide <= max) return { w, h };
  const scale = max / longSide;
  return { w: Math.round(w * scale), h: Math.round(h * scale) };
}

/** Draws a bitmap/canvas to a size-limited JPEG blob. */
export async function toJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  max = MAX_SIDE,
): Promise<Blob> {
  const { w, h } = targetSize(width, height, max);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('invalid');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('invalid'))), 'image/jpeg', JPEG_QUALITY),
  );
}

/** Decodes an image file (EXIF rotation applied) and returns a JPEG of at most 2000 px. */
export async function prepareImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('invalid');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('invalid');
  }
  try {
    return await toJpeg(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}
