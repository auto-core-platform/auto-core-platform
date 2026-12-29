import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { components } from '@/api/generated/openapi'

import { fetchWithAuth } from '../client'

import { parseErrorResponse, WORKSHOP_API } from './request'

export type OrderDocuments = components['schemas']['WorkshopOrderDocumentsDto']
export type OrderDocument = components['schemas']['VehicleDocumentDto']
export type OrderPhoto = components['schemas']['WorkshopOrderPhotoDto']
export type OrderDocumentCategory = OrderDocument['category']

export const ORDER_DOCUMENT_CATEGORIES: OrderDocumentCategory[] = ['REPORT', 'INSURANCE', 'PHOTO', 'OTHER']
export const ORDER_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024

const documentsKey = (orderId: string) => ['workshop', 'order-documents', orderId] as const
const documentsUrl = (orderId: string) => `${WORKSHOP_API}/orders/${orderId}/documents`

async function request(url: string, fallback: string, init?: RequestInit): Promise<Response> {
  const response = await fetchWithAuth(url, init)
  if (!response.ok) throw await parseErrorResponse(response, fallback)
  return response
}

export function useOrderDocuments(orderId: string, enabled: boolean) {
  return useQuery({
    queryKey: documentsKey(orderId),
    enabled,
    queryFn: async (): Promise<OrderDocuments> => {
      const body = (await (await request(documentsUrl(orderId), 'Failed to load the documents')).json()) as Partial<OrderDocuments>
      return { documents: body.documents ?? [], photos: body.photos ?? [] }
    },
  })
}

function useRefreshDocuments(orderId: string) {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: documentsKey(orderId) })
}

export function useUploadOrderDocument(orderId: string) {
  const onSettled = useRefreshDocuments(orderId)
  return useMutation({
    mutationKey: ['workshop', 'order', 'documents', 'upload'],
    mutationFn: (file: File) => {
      const body = new FormData()
      body.set('file', file)
      return request(documentsUrl(orderId), 'Failed to upload the file', { method: 'POST', body })
    },
    onSettled,
  })
}

export function useSetOrderDocumentCategory(orderId: string) {
  const onSettled = useRefreshDocuments(orderId)
  return useMutation({
    mutationKey: ['workshop', 'order', 'documents', 'category'],
    mutationFn: ({ id, category }: { id: string; category: OrderDocumentCategory }) =>
      request(`${documentsUrl(orderId)}/${id}`, 'Failed to change the kind', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category }),
      }),
    onSettled,
  })
}

export function useDeleteOrderDocument(orderId: string) {
  const onSettled = useRefreshDocuments(orderId)
  return useMutation({
    mutationKey: ['workshop', 'order', 'documents', 'delete'],
    mutationFn: (id: string) => request(`${documentsUrl(orderId)}/${id}`, 'Failed to delete the file', { method: 'DELETE' }),
    onSettled,
  })
}

export function useRestoreOrderDocument(orderId: string) {
  const onSettled = useRefreshDocuments(orderId)
  return useMutation({
    mutationKey: ['workshop', 'order', 'documents', 'restore'],
    mutationFn: (id: string) => request(`${documentsUrl(orderId)}/${id}/restore`, 'Failed to restore the file', { method: 'POST' }),
    onSettled,
  })
}

export async function fetchOrderDocument(orderId: string, documentId: string): Promise<Blob> {
  return (await request(`${documentsUrl(orderId)}/${documentId}/content`, 'Failed to load the file')).blob()
}

export async function fetchOrderPhoto(orderId: string, mediaId: string): Promise<Blob> {
  return (await request(`${WORKSHOP_API}/orders/${orderId}/photos/${mediaId}/content`, 'Failed to load the photo')).blob()
}
