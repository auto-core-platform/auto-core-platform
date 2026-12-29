import { useCallback } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { purchaseOrderKeys } from './purchase-orders'

export type OrderFiles = components['schemas']['OrderFilesResponseDto']
export type OrderFileGroup = components['schemas']['OrderFileGroupDto']
export type OrderFormat = components['schemas']['OrderFormatResponseDto']
export type OrderFileSpec = components['schemas']['OrderFileSpecDto']
export type OrderFileColumn = components['schemas']['OrderFileColumnDto']
export type OrderSetting = components['schemas']['OrderSettingResponseDto']
export type SaveOrderSetting = components['schemas']['SaveOrderSettingDto']
export type OrderPreview = components['schemas']['OrderPreviewResponseDto']
export type OrderPreviewSource = components['schemas']['OrderPreviewSourceDto']

const SETUP_API = '/api/order-setup'
const filesApi = (orderId: string) => `/api/purchase-orders/${orderId}/order-files`

export const orderSetupKeys = {
  all: ['order-setup'] as const,
  formats: () => [...orderSetupKeys.all, 'formats'] as const,
  settings: (vendorId: string) => [...orderSetupKeys.all, 'settings', vendorId] as const,
  previewOrders: (vendorId: string) => [...orderSetupKeys.all, 'preview-orders', vendorId] as const,
}

/** Under the order detail, so line edits that refresh the order refresh the files too. */
export const orderFilesKey = (orderId: string) => [...purchaseOrderKeys.detail(orderId), 'order-files'] as const

async function request(url: string, method: string, body?: unknown): Promise<Response> {
  const res = await fetchWithAuth(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) await throwHttpError(res, i18n.t('finance:orderFiles.requestFailed'))
  return res
}

const read = async <T,>(url: string): Promise<T> => (await request(url, 'GET')).json() as Promise<T>

const orderFilesQuery = (orderId: string) => ({
  queryKey: orderFilesKey(orderId),
  queryFn: () => read<OrderFiles>(filesApi(orderId)),
})

export function useOrderFiles(orderId: string) {
  return useQuery({ ...orderFilesQuery(orderId), enabled: orderId !== '' })
}

/** Loads the files anew, e.g. after a quantity was just saved. */
export function useFreshOrderFiles(orderId: string) {
  const queryClient = useQueryClient()
  return useCallback(() => queryClient.fetchQuery({ ...orderFilesQuery(orderId), staleTime: 0 }), [queryClient, orderId])
}

export type OrderOptions = { orderType?: string | null; backOrderAllowed?: boolean }

export function useSetOrderType(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, 'order-type'],
    mutationFn: (options: OrderOptions) => request(`${filesApi(orderId)}/order-type`, 'PUT', options),
    onSettled: () => queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all }),
  })
}

export function useDownloadOrderFile(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, 'order-file-download'],
    mutationFn: async (input: { settingId: string; acknowledgeRepeat: boolean }) => {
      const res = await request(`${filesApi(orderId)}/${input.settingId}/download`, 'POST', {
        acknowledgeRepeat: input.acknowledgeRepeat,
      })
      const fileName = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1]
      return {
        blob: await res.blob(),
        fileName: fileName ?? 'order.txt',
        signalFile: res.headers.get('X-Order-Signal-File'),
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: orderFilesKey(orderId) }),
  })
}

export function useConfirmOrderUpload(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...purchaseOrderKeys.all, 'order-file-confirm'],
    mutationFn: (input: { settingId: string; portalOrderNumber: string }) =>
      request(`${filesApi(orderId)}/${input.settingId}/confirm`, 'POST', {
        portalOrderNumber: input.portalOrderNumber || null,
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all }),
  })
}

export function useOrderFormats() {
  return useQuery({ queryKey: orderSetupKeys.formats(), queryFn: () => read<OrderFormat[]>(`${SETUP_API}/formats`) })
}

export function useOrderSettings(vendorId: string) {
  return useQuery({
    queryKey: orderSetupKeys.settings(vendorId),
    queryFn: () => read<OrderSetting[]>(`${SETUP_API}/vendors/${vendorId}/settings`),
  })
}

export function useOrderPreviewSources(vendorId: string) {
  return useQuery({
    queryKey: orderSetupKeys.previewOrders(vendorId),
    queryFn: () => read<OrderPreviewSource[]>(`${SETUP_API}/preview-orders?vendorId=${vendorId}`),
  })
}

export function useOrderSetupMutations(vendorId: string) {
  const queryClient = useQueryClient()
  const onSettled = () => queryClient.invalidateQueries({ queryKey: orderSetupKeys.all })
  return {
    saveSetting: useMutation({
      mutationKey: [...orderSetupKeys.all, 'save-setting'],
      mutationFn: (body: SaveOrderSetting) => request(`${SETUP_API}/vendors/${vendorId}/settings`, 'PUT', body),
      onSettled,
    }),
    removeSetting: useMutation({
      mutationKey: [...orderSetupKeys.all, 'remove-setting'],
      mutationFn: (id: string) => request(`${SETUP_API}/vendors/${vendorId}/settings/${id}`, 'DELETE'),
      onSettled,
    }),
    saveFormat: useMutation({
      mutationKey: [...orderSetupKeys.all, 'save-format'],
      mutationFn: (input: { id?: string; name: string; spec: OrderFileSpec }) =>
        request(
          input.id ? `${SETUP_API}/formats/${input.id}` : `${SETUP_API}/formats`,
          input.id ? 'PUT' : 'POST',
          { name: input.name, spec: input.spec },
        ),
      onSettled,
    }),
    removeFormat: useMutation({
      mutationKey: [...orderSetupKeys.all, 'remove-format'],
      mutationFn: (id: string) => request(`${SETUP_API}/formats/${id}`, 'DELETE'),
      onSettled,
    }),
    previewFormat: useMutation({
      mutationKey: [...orderSetupKeys.all, 'preview'],
      mutationFn: async (input: { spec: OrderFileSpec; purchaseOrderId: string }) =>
        (await request(`${SETUP_API}/preview`, 'POST', input)).json() as Promise<OrderPreview>,
    }),
  }
}
