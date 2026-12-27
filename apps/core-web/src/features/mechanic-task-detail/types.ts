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
  /** `offline`: the request did not get through; it goes out again once the connection is back. */
  status: 'waiting' | 'uploading' | 'offline' | 'failed'
  /** Stays set while a photo that went offline is being sent again. */
  held: boolean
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
