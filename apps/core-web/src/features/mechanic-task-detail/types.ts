import type { PauseTaskPayload, SwitchTaskPayload } from '@/api/mechanic'

export type PauseReason = PauseTaskPayload['pauseReason']
export type SwitchReason = SwitchTaskPayload['previousPauseReason']
export type SaveState = 'idle' | 'saving' | 'saved' | 'error'
export type UploadState = 'idle' | 'uploading' | 'done' | 'error'
export type MediaAttachment = { id: string; name: string; mimeType: string; previewUrl: string | null }
export type QueuedUpload = {
  key: string
  file: File
  previewUrl: string | null
  status: 'waiting' | 'uploading' | 'failed'
}
export type MediaTileData = {
  /** Media id once stored, otherwise the queue key. */
  key: string
  /** File name of a photo picked on this device; photos from the server are numbered instead. */
  name: string | null
  number: number
  url: string | null
  isVideo: boolean
  status: QueuedUpload['status'] | 'ready' | 'sent'
}
export type VoiceNoteState =
  | 'idle'
  | 'unsupported'
  | 'recording'
  | 'processing'
  | 'draft-ready'
  | 'accepted'
  | 'error'

export type PartRequestForm = {
  itemNo: string
  description: string
  qty: string
}
