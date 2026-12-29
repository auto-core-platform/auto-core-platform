import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { fetchWithAuth } from '@/api/client'
import { CHECK_IN_INSPECTION_SAVE_KEY } from '@/api/workshop-check-in-inspection-save'
import { workshopKeys } from '@/api/workshop'
import { createCheckInHttpError } from '@/features/workshop/check-in/check-in-errors'
import {
  CHECK_IN_ABSENT_ACKNOWLEDGEMENT_VERSION,
  CHECK_IN_ACKNOWLEDGEMENT_VERSION,
  CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_VERSION,
} from '@/features/workshop/check-in/check-in-signature'

const WORKSHOP_API = '/api/workshop'

export type WorkshopCheckIn = components['schemas']['WorkshopCheckInResponseDto']
export type WorkshopCheckInInspection =
  components['schemas']['WorkshopInspectionResponseDto']
export type CheckInDamageMarker =
  components['schemas']['CheckInDamageMarkerDto']
export type CheckInCondition = components['schemas']['CheckInConditionDto']
export type UpdateWorkshopCheckInPayload =
  components['schemas']['UpdateWorkshopCheckInDto']

/** Media row returned by check-in upload routes (not yet in OpenAPI). */
export type WorkshopCheckInMedia = {
  id: string
  purpose: 'CHECK_IN' | 'CHECK_IN_SIGNATURE'
  mime_type: string
  size_bytes: number
  preview_url?: string | null
  processing_status?: 'PENDING' | 'READY' | 'FAILED'
}

export const workshopCheckInKeys = {
  all: [...workshopKeys.all, 'checkIn'] as const,
  record: (orderId: string) =>
    [...workshopCheckInKeys.all, 'record', orderId] as const,
  inspection: (orderId: string) =>
    [...workshopCheckInKeys.all, 'inspection', orderId] as const,
  media: (orderId: string) =>
    [...workshopCheckInKeys.all, 'media', orderId] as const,
  addenda: (orderId: string) =>
    [...workshopCheckInKeys.all, 'addenda', orderId] as const,
}

async function parseCheckInErrorResponse(response: Response): Promise<never> {
  const body = (await response.json().catch(() => ({}))) as {
    message?: string | string[]
    code?: string
  }
  throw createCheckInHttpError(response, body)
}

export async function fetchWorkshopCheckInRecord(
  orderId: string,
): Promise<WorkshopCheckIn | null> {
  const response = await fetchWithAuth(
    `${WORKSHOP_API}/orders/${orderId}/check-in`,
  )
  if (!response.ok) {
    return parseCheckInErrorResponse(response)
  }
  if (typeof response.text === 'function') {
    const text = await response.text()
    if (!text.trim()) {
      return null
    }
    return JSON.parse(text) as WorkshopCheckIn | null
  }
  return (await response.json()) as WorkshopCheckIn | null
}

export async function createWorkshopCheckInRecord(
  orderId: string,
  checkInId: string,
): Promise<WorkshopCheckIn> {
  const response = await fetchWithAuth(
    `${WORKSHOP_API}/orders/${orderId}/check-in`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: checkInId }),
    },
  )
  if (!response.ok) {
    return parseCheckInErrorResponse(response)
  }
  return response.json() as Promise<WorkshopCheckIn>
}

export async function updateWorkshopCheckInDraft(
  orderId: string,
  payload: UpdateWorkshopCheckInPayload,
): Promise<WorkshopCheckIn> {
  const response = await fetchWithAuth(
    `${WORKSHOP_API}/orders/${orderId}/check-in`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  )
  if (!response.ok) {
    return parseCheckInErrorResponse(response)
  }
  return response.json() as Promise<WorkshopCheckIn>
}

export type CheckInAbsenceReason = components['schemas']['WorkshopCheckInAbsenceReason']

export type CompleteWorkshopCheckInPayload = {
  expectedRevision: number
  acknowledgementLocale: 'de' | 'en'
} & (
  | { signatureMediaId: string; signedByName: string }
  /** The customer is not there: a reason replaces name and signature. */
  | { absenceReason: CheckInAbsenceReason }
)

function completionRequest(payload: CompleteWorkshopCheckInPayload) {
  const common = {
    expected_revision: payload.expectedRevision,
    acknowledgement_locale: payload.acknowledgementLocale,
  }
  if ('absenceReason' in payload) {
    return {
      url: (orderId: string) => `${WORKSHOP_API}/orders/${orderId}/check-in/complete-without-customer`,
      body: {
        ...common,
        reason: payload.absenceReason,
        acknowledgement_version: CHECK_IN_ABSENT_ACKNOWLEDGEMENT_VERSION,
      },
    }
  }
  return {
    url: (orderId: string) => `${WORKSHOP_API}/orders/${orderId}/check-in/complete`,
    body: {
      ...common,
      signature_media_id: payload.signatureMediaId,
      signed_by_name: payload.signedByName,
      acknowledgement_version: CHECK_IN_ACKNOWLEDGEMENT_VERSION,
      acknowledged: true,
    },
  }
}

export async function completeWorkshopCheckIn(
  orderId: string,
  payload: CompleteWorkshopCheckInPayload,
): Promise<WorkshopCheckIn> {
  const { url, body } = completionRequest(payload)
  const response = await fetchWithAuth(url(orderId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    return parseCheckInErrorResponse(response)
  }
  return response.json() as Promise<WorkshopCheckIn>
}

export type WorkshopCheckInMediaUploadResult = {
  media: WorkshopCheckInMedia
  httpStatus: number
}

/** One upload attempt, for a photo on a slow connection. Repeating is safe: the server knows the upload by its id. */
const UPLOAD_TIMEOUT_MS = 180_000

export async function uploadWorkshopCheckInMedia(
  orderId: string,
  input: {
    file: File
    clientUploadId: string
    expectedRevision: number
    purpose?: 'CHECK_IN' | 'CHECK_IN_SIGNATURE'
  },
): Promise<WorkshopCheckInMediaUploadResult> {
  const form = new FormData()
  form.append('file', input.file)
  form.append('client_upload_id', input.clientUploadId)
  form.append('purpose', input.purpose ?? 'CHECK_IN')
  form.append('expected_revision', String(input.expectedRevision))

  const response = await fetchWithAuth(
    `${WORKSHOP_API}/orders/${orderId}/check-in/media`,
    {
      method: 'POST',
      body: form,
      timeoutMs: UPLOAD_TIMEOUT_MS,
    },
  )
  if (!response.ok) {
    return parseCheckInErrorResponse(response)
  }
  const media = (await response.json()) as WorkshopCheckInMedia
  return { media, httpStatus: response.status }
}

/** Removes one photo of an unsigned check-in; `null` when the server no longer has it. */
export async function deleteWorkshopCheckInMedia(
  orderId: string,
  mediaId: string,
  expectedRevision: number,
): Promise<{ revision: number } | null> {
  const response = await fetchWithAuth(
    `${WORKSHOP_API}/orders/${orderId}/check-in/media/${mediaId}?expected_revision=${expectedRevision}`,
    { method: 'DELETE' },
  )
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    return parseCheckInErrorResponse(response)
  }
  return response.json() as Promise<{ revision: number }>
}

export async function fetchWorkshopCheckInMedia(
  orderId: string,
): Promise<WorkshopCheckInMedia[]> {
  const response = await fetchWithAuth(
    `${WORKSHOP_API}/orders/${orderId}/check-in/media`,
  )
  if (!response.ok) {
    return parseCheckInErrorResponse(response)
  }
  const json = (await response.json()) as { data?: WorkshopCheckInMedia[] }
  return json.data ?? []
}

export function useWorkshopCheckIn(orderId: string, enabled = true) {
  return useQuery<WorkshopCheckIn | null>({
    queryKey: workshopCheckInKeys.record(orderId),
    enabled,
    queryFn: () => fetchWorkshopCheckInRecord(orderId),
  })
}

export function useWorkshopCheckInInspection(orderId: string, enabled = true) {
  return useQuery<WorkshopCheckInInspection>({
    queryKey: workshopCheckInKeys.inspection(orderId),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${orderId}/check-in/inspection`,
      )
      if (!response.ok) {
        throw new Error('Failed to load check-in inspection')
      }
      return response.json() as Promise<WorkshopCheckInInspection>
    },
  })
}

export function useCreateWorkshopCheckIn() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: { orderId: string; checkInId: string }) =>
      createWorkshopCheckInRecord(payload.orderId, payload.checkInId),
    onSuccess: async (data, payload) => {
      const queryKey = workshopCheckInKeys.record(payload.orderId)
      // A read sent before the create still answers "no check-in" and would replace the new record.
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(queryKey, data)
    },
  })
}

export function useUpdateWorkshopCheckInDraft() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopCheckInKeys.all, 'draft', 'update'],
    // A paused mutation never settles and several would share one expected_revision (AUT-3901).
    networkMode: 'always',
    mutationFn: (payload: {
      orderId: string
      body: UpdateWorkshopCheckInPayload
    }) => updateWorkshopCheckInDraft(payload.orderId, payload.body),
    onSuccess: (data, payload) => {
      queryClient.setQueryData(workshopCheckInKeys.record(payload.orderId), data)
    },
  })
}

export function useCompleteWorkshopCheckIn() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: CompleteWorkshopCheckInPayload & { orderId: string }) =>
      completeWorkshopCheckIn(payload.orderId, payload),
    onSuccess: (data, payload) => {
      queryClient.setQueryData(workshopCheckInKeys.record(payload.orderId), data)
    },
  })
}

export function useUploadWorkshopCheckInMedia() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: {
      orderId: string
      file: File
      clientUploadId: string
      expectedRevision: number
      purpose?: 'CHECK_IN' | 'CHECK_IN_SIGNATURE'
    }) =>
      uploadWorkshopCheckInMedia(payload.orderId, {
        file: payload.file,
        clientUploadId: payload.clientUploadId,
        expectedRevision: payload.expectedRevision,
        purpose: payload.purpose,
      }).then((result) => result.media),
    onSuccess: (_data, payload) => {
      void queryClient.invalidateQueries({
        queryKey: workshopCheckInKeys.media(payload.orderId),
      })
      void queryClient.invalidateQueries({
        queryKey: workshopCheckInKeys.record(payload.orderId),
      })
    },
  })
}

export function useWorkshopCheckInMedia(orderId: string, enabled = true) {
  return useQuery({
    queryKey: workshopCheckInKeys.media(orderId),
    enabled,
    queryFn: () => fetchWorkshopCheckInMedia(orderId),
  })
}

export function useUpdateWorkshopCheckInInspection() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: CHECK_IN_INSPECTION_SAVE_KEY,
    // Like the draft: answers are queued by the caller, never paused here (AUT-3901).
    networkMode: 'always',
    mutationFn: async (payload: {
      orderId: string
      expectedRevision: number
      items: Array<{ id: string; passed?: boolean; notes?: string | null }>
    }) => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${payload.orderId}/check-in/inspection`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expected_revision: payload.expectedRevision,
            items: payload.items,
          }),
        },
      )
      if (!response.ok) {
        return parseCheckInErrorResponse(response)
      }
      const inspection = (await response.json()) as WorkshopCheckInInspection
      await queryClient.fetchQuery({
        queryKey: workshopCheckInKeys.record(payload.orderId),
        queryFn: () => fetchWorkshopCheckInRecord(payload.orderId),
        // The PATCH bumped the revision; never serve the cached (stale) record.
        staleTime: 0,
        networkMode: 'always',
      })
      return inspection
    },
    onSuccess: async (data, payload) => {
      const queryKey = workshopCheckInKeys.inspection(payload.orderId)
      // A read sent before the save would put the old answers back.
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(queryKey, data)
    },
  })
}

export async function fetchCheckInProtocolPdf(orderId: string): Promise<Blob> {
  const response = await fetchWithAuth(
    `${WORKSHOP_API}/orders/${orderId}/check-in/protocol/pdf`,
    { headers: { Accept: 'application/pdf' }, cache: 'no-store' },
  )
  if (!response.ok) {
    return parseCheckInErrorResponse(response)
  }
  return response.blob()
}

export function useSendCheckInProtocolEmail() {
  return useMutation({
    mutationKey: [...workshopCheckInKeys.all, 'protocol', 'email'],
    mutationFn: async (orderId: string): Promise<{ sentTo: string }> => {
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${orderId}/check-in/protocol/email`,
        { method: 'POST' },
      )
      if (!response.ok) {
        return parseCheckInErrorResponse(response)
      }
      return response.json()
    },
  })
}

export type WorkshopCheckInAddendum = components['schemas']['WorkshopCheckInAddendumDto']

export function useCheckInAddenda(orderId: string) {
  return useQuery<WorkshopCheckInAddendum[]>({
    queryKey: workshopCheckInKeys.addenda(orderId),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/check-in/addenda`)
      if (!response.ok) {
        return parseCheckInErrorResponse(response)
      }
      return ((await response.json()) as { data: WorkshopCheckInAddendum[] }).data
    },
  })
}

export type CreateCheckInAddendumPayload = {
  orderId: string
  /** Stable for one dialog, so a repeated request is stored once. */
  id: string
  text: string
  damage: { zoneId: string; type: string } | null
  photos: File[]
  signature: { name: string; image: Blob } | null
  acknowledgementLocale: 'de' | 'en'
}

function addendumForm(payload: CreateCheckInAddendumPayload): FormData {
  const form = new FormData()
  form.append('id', payload.id)
  form.append('text', payload.text)
  form.append('acknowledgement_locale', payload.acknowledgementLocale)
  if (payload.damage) {
    form.append('zone_id', payload.damage.zoneId)
    form.append('damage_type', payload.damage.type)
  }
  payload.photos.forEach((photo) => form.append('photos', photo))
  if (payload.signature) {
    form.append('signed_by_name', payload.signature.name)
    form.append('acknowledgement_version', CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_VERSION)
    form.append('signature', payload.signature.image, 'signature.png')
  }
  return form
}

export function useCreateCheckInAddendum() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopCheckInKeys.all, 'addenda', 'create'],
    mutationFn: async (payload: CreateCheckInAddendumPayload): Promise<WorkshopCheckInAddendum> => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${payload.orderId}/check-in/addenda`, {
        method: 'POST',
        body: addendumForm(payload),
        timeoutMs: UPLOAD_TIMEOUT_MS,
      })
      if (!response.ok) {
        return parseCheckInErrorResponse(response)
      }
      return response.json() as Promise<WorkshopCheckInAddendum>
    },
    // Also after an error: a request whose response was lost may have been stored.
    onSettled: (_data, _error, payload) =>
      queryClient.invalidateQueries({ queryKey: workshopCheckInKeys.addenda(payload.orderId) }),
  })
}
