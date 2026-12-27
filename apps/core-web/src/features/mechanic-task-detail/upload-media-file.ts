import type { MediaUploadPolicy, RequestMediaUploadPayload, CreateMediaPayload } from '@/api/mechanic'
import { downscaleCheckInPhoto } from '@/features/workshop/check-in/check-in-photo-downscale'

/** The storage bucket refused the file. */
export class StorageUploadError extends Error {}

type UploadCalls = {
  createPolicy: (input: { taskId: string; payload: RequestMediaUploadPayload }) => Promise<MediaUploadPolicy>
  saveMetadata: (input: { taskId: string; payload: CreateMediaPayload }) => Promise<{ id: string }>
}

/** Shrinks a large photo, stores it directly in the bucket and registers it for the task. */
export async function uploadMediaFile(taskId: string, original: File, calls: UploadCalls): Promise<{ id: string }> {
  const file = original.type.startsWith('image/') ? await downscaleCheckInPhoto(original) : original
  const mimeType = file.type as RequestMediaUploadPayload['mimeType']
  const policy = await calls.createPolicy({
    taskId,
    payload: { mimeType, sizeBytes: file.size, filename: file.name },
  })

  const formData = new FormData()
  for (const [key, value] of Object.entries(policy.formFields)) {
    formData.append(key, value)
  }
  formData.append('file', file)
  const response = await fetch(policy.uploadUrl, { method: 'POST', body: formData })
  if (!response.ok) {
    console.error('[MechanicTaskDetail] Storage upload failed:', response.status, response.statusText)
    throw new StorageUploadError()
  }

  return calls.saveMetadata({
    taskId,
    payload: {
      storageKey: policy.storageKey,
      storageBucket: policy.storageBucket,
      mimeType,
      sizeBytes: file.size,
    },
  })
}
