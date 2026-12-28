import sharp from 'sharp';

const PHOTO_EDGE_PX = 800;
const SIGNATURE_EDGE_PX = 1200;

/** Dimension-bounded PNG or JPEG bytes the template accepts; `null` when undecodable. */
async function normalize(
  dataUrl: string,
  edge: number,
  format: 'jpeg' | 'png',
): Promise<Buffer | null> {
  // Any stored image type (also webp) is decoded by sharp, so only the payload matters here.
  const payload = dataUrl.slice(dataUrl.indexOf(',') + 1);
  try {
    return await sharp(Buffer.from(payload, 'base64'))
      .rotate()
      .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
      .toFormat(format)
      .toBuffer();
  } catch {
    return null;
  }
}

export type CheckInPictures = {
  images: Record<string, Buffer>;
  /** Image name per media id; photos that cannot be decoded are absent. */
  photos: Record<string, string>;
  /** Image name; null when the check-in has no signature. */
  signature: string | null;
};

/**
 * Prepares the frozen check-in pictures. A photo that cannot be decoded is left out, the
 * signature is legal evidence and must decode.
 */
export async function prepareCheckInPictures(
  photoDataUrls: Record<string, string>,
  signatureDataUrl: string | null,
  photoIds: string[],
): Promise<CheckInPictures> {
  const images: Record<string, Buffer> = {};
  const photos: Record<string, string> = {};
  for (const [index, id] of photoIds.entries()) {
    const url = photoDataUrls[id];
    const bytes = url ? await normalize(url, PHOTO_EDGE_PX, 'jpeg') : null;
    if (!bytes) continue;
    const name = `photo-${index + 1}.jpg`;
    images[name] = bytes;
    photos[id] = name;
  }
  if (signatureDataUrl === null) return { images, photos, signature: null };
  const signature = await normalize(signatureDataUrl, SIGNATURE_EDGE_PX, 'png');
  if (!signature) {
    throw new Error('Check-in signature could not be read for PDF rendering');
  }
  images['signature.png'] = signature;
  return { images, photos, signature: 'signature.png' };
}
