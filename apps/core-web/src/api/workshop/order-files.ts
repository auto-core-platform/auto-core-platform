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

/** Where a list of files lives: at a workshop order, or at a vehicle (AUT-3649). Both show the same store. */
export type FileStore = {
  key: readonly string[]
  url: string
  photoUrl: (photoId: string) => string
}

/** One prefix for every list, so a change in one view also refreshes the other. */
const FILES_KEY = ['workshop', 'order-documents'] as const

export function orderFileStore(orderId: string): FileStore {
  const order = `${WORKSHOP_API}/orders/${orderId}`
  return { key: [...FILES_KEY, orderId], url: `${order}/documents`, photoUrl: (id) => `${order}/photos/${id}/content` }
}

export function vehicleFileStore(vehicleId: string): FileStore {
  const vehicle = `/api/vehicles/${vehicleId}`
  return { key: [...FILES_KEY, 'vehicle', vehicleId], url: `${vehicle}/documents`, photoUrl: (id) => `${vehicle}/workshop-photos/${id}/content` }
}

async function request(url: string, fallback: string, init?: RequestInit): Promise<Response> {
  const response = await fetchWithAuth(url, init)
  if (!response.ok) throw await parseErrorResponse(response, fallback)
  return response
}

export function useOrderDocuments(store: FileStore, enabled: boolean) {
  return useQuery({
    queryKey: store.key,
    enabled,
    queryFn: async (): Promise<OrderDocuments> => {
      const body = (await (await request(store.url, 'Failed to load the documents')).json()) as Partial<OrderDocuments>
      return { documents: body.documents ?? [], photos: body.photos ?? [] }
    },
  })
}

function useRefreshDocuments() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: FILES_KEY })
}

export function useUploadOrderDocument(store: FileStore) {
  const onSettled = useRefreshDocuments()
  return useMutation({
    mutationKey: ['workshop', 'order', 'documents', 'upload'],
    mutationFn: (file: File) => {
      const body = new FormData()
      body.set('file', file)
      return request(store.url, 'Failed to upload the file', { method: 'POST', body })
    },
    onSettled,
  })
}

export function useSetOrderDocumentCategory(store: FileStore) {
  const onSettled = useRefreshDocuments()
  return useMutation({
    mutationKey: ['workshop', 'order', 'documents', 'category'],
    mutationFn: ({ id, category }: { id: string; category: OrderDocumentCategory }) =>
      request(`${store.url}/${id}`, 'Failed to change the kind', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category }),
      }),
    onSettled,
  })
}

export function useDeleteOrderDocument(store: FileStore) {
  const onSettled = useRefreshDocuments()
  return useMutation({
    mutationKey: ['workshop', 'order', 'documents', 'delete'],
    mutationFn: (id: string) => request(`${store.url}/${id}`, 'Failed to delete the file', { method: 'DELETE' }),
    onSettled,
  })
}

export function useRestoreOrderDocument(store: FileStore) {
  const onSettled = useRefreshDocuments()
  return useMutation({
    mutationKey: ['workshop', 'order', 'documents', 'restore'],
    mutationFn: (id: string) => request(`${store.url}/${id}/restore`, 'Failed to restore the file', { method: 'POST' }),
    onSettled,
  })
}

export async function fetchOrderDocument(store: FileStore, documentId: string): Promise<Blob> {
  return (await request(`${store.url}/${documentId}/content`, 'Failed to load the file')).blob()
}

export async function fetchOrderPhoto(store: FileStore, photoId: string): Promise<Blob> {
  return (await request(store.photoUrl(photoId), 'Failed to load the photo')).blob()
}
