import type { LoanerDamageInput } from '@/api/loaner-vehicles'

export type LoanerDamageZone = LoanerDamageInput['zone']

/** Sketch layout (top view, front at the top): 3 columns. */
export const LOANER_DAMAGE_SKETCH_ROWS: ReadonlyArray<ReadonlyArray<LoanerDamageZone>> = [
  ['FRONT_LEFT', 'FRONT', 'FRONT_RIGHT'],
  ['LEFT', 'ROOF', 'RIGHT'],
  ['REAR_LEFT', 'REAR', 'REAR_RIGHT'],
  ['GLASS', 'INTERIOR', 'WHEELS'],
]

export type LoanerDamageDraft = LoanerDamageInput & { key: string }

const MAX_PHOTO_EDGE = 1280
/** Keep in line with the API: `loaner-damage.rules.ts` (400k chars per photo, 4 new damages per protocol). */
export const LOANER_DAMAGE_MAX_DRAFTS = 4
const MAX_PHOTO_CHARS = 380_000

/** Downscales a camera photo to a JPEG data URL that fits the API limit. */
export async function downscalePhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  for (const quality of [0.8, 0.6, 0.4]) {
    const url = canvas.toDataURL('image/jpeg', quality)
    if (url.length <= MAX_PHOTO_CHARS) return url
  }
  throw new Error('photo-too-large')
}

/** API payload of the drafts (the local key is dropped). */
export function toDamagePayload(drafts: LoanerDamageDraft[]): LoanerDamageInput[] | undefined {
  if (drafts.length === 0) return undefined
  return drafts.map(({ zone, note, photoDataUrl }) => ({ zone, note: note.trim(), photoDataUrl }))
}
