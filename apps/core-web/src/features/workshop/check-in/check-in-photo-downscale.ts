/** Long edge the API stores check-in photos with (`CHECK_IN_PHOTO_MAIN_LIMITS`). */
export const CHECK_IN_PHOTO_MAX_EDGE = 2048
const JPEG_QUALITY = 0.85

function renderJpeg(bitmap: ImageBitmap, scale: number): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) return Promise.resolve(null)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
}

/**
 * Shrinks a phone photo before it is queued and sent. A photo the browser cannot decode or
 * that is already small enough is returned unchanged, so the API decides about it.
 */
export async function downscaleCheckInPhoto(file: File): Promise<File> {
  if (typeof createImageBitmap !== 'function') return file
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return file
  }
  try {
    const scale = CHECK_IN_PHOTO_MAX_EDGE / Math.max(bitmap.width, bitmap.height)
    if (scale >= 1) return file
    const blob = await renderJpeg(bitmap, scale)
    if (!blob) return file
    const name = `${file.name.replace(/\.[^.]*$/, '')}.jpg`
    return new File([blob], name, { type: 'image/jpeg' })
  } finally {
    bitmap.close()
  }
}
