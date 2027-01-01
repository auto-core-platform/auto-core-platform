import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { components } from '@/api/generated/openapi'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'

export type ClaimDocument = components['schemas']['WarrantyClaimDocumentDto']

/** One claim's files (AUT-4232). */
export type ClaimDocumentsRef = { orderId: string; claimId: string }

export const claimDocumentKeys = {
  claim: ({ orderId, claimId }: ClaimDocumentsRef) => ['warranty-claims', 'documents', orderId, claimId] as const,
}

const documentsUrl = ({ orderId, claimId }: ClaimDocumentsRef) =>
  `/api/workshop/orders/${orderId}/warranty-claims/${claimId}/documents`

async function request(url: string, fallback: string, init?: RequestInit): Promise<Response> {
  const response = await fetchWithAuth(url, init)
  if (!response.ok) throw await parseHttpError(response, fallback)
  return response
}

export function useClaimDocuments(ref: ClaimDocumentsRef, enabled: boolean) {
  return useQuery({
    queryKey: claimDocumentKeys.claim(ref),
    enabled,
    queryFn: async (): Promise<ClaimDocument[]> => {
      const body = (await (await request(documentsUrl(ref), 'Failed to load the files')).json()) as {
        data?: ClaimDocument[]
      }
      return Array.isArray(body.data) ? body.data : []
    },
  })
}

function useRefresh(ref: ClaimDocumentsRef) {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: claimDocumentKeys.claim(ref) })
}

export function useUploadClaimDocument(ref: ClaimDocumentsRef) {
  const onSettled = useRefresh(ref)
  return useMutation({
    mutationKey: ['warranty-claims', 'documents', 'upload'],
    mutationFn: (file: File) => {
      const body = new FormData()
      body.set('file', file)
      return request(documentsUrl(ref), 'Failed to upload the file', { method: 'POST', body })
    },
    onSettled,
  })
}

export function useAttachClaimPhoto(ref: ClaimDocumentsRef) {
  const onSettled = useRefresh(ref)
  return useMutation({
    mutationKey: ['warranty-claims', 'documents', 'attach-photo'],
    mutationFn: (mediaId: string) =>
      request(`${documentsUrl(ref)}/photos`, 'Failed to add the photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaId }),
      }),
    onSettled,
  })
}

export function useDeleteClaimDocument(ref: ClaimDocumentsRef) {
  const onSettled = useRefresh(ref)
  return useMutation({
    mutationKey: ['warranty-claims', 'documents', 'delete'],
    mutationFn: (documentId: string) =>
      request(`${documentsUrl(ref)}/${documentId}`, 'Failed to delete the file', { method: 'DELETE' }),
    onSettled,
  })
}

export async function fetchClaimDocument(ref: ClaimDocumentsRef, documentId: string): Promise<Blob> {
  return (await request(`${documentsUrl(ref)}/${documentId}/content`, 'Failed to load the file')).blob()
}

export async function fetchClaimArchive(ref: ClaimDocumentsRef): Promise<Blob> {
  return (await request(`${documentsUrl(ref)}/archive`, 'Failed to load the files')).blob()
}
