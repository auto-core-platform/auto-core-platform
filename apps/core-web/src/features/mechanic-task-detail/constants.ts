import type { PauseReason, SwitchReason } from './types'

export const DIAGNOSTICS_AUTOSAVE_DEBOUNCE_MS = 750
export const MEDIA_UPLOAD_DONE_RESET_MS = 4000

export const PAUSE_REASONS: PauseReason[] = ['WAITING_PARTS', 'WAITING_CUSTOMER', 'OTHER']
export const PAUSE_NOTE_MAX_LENGTH = 200

export const SWITCH_REASONS: SwitchReason[] = [
  'WAITING_PARTS',
  'WAITING_CUSTOMER',
  'SWITCHED_TO_HIGHER_PRIORITY',
]

export const ALLOWED_MEDIA_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/quicktime',
])

export const PREFERRED_VOICE_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
]

export const EMPTY_PART_REQUEST_FORM = { itemNo: '', description: '', qty: '1' }

export const FINDING_NOTES_ID = 'mechanic-finding-notes'
