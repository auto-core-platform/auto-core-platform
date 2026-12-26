import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { invoiceKeys } from './sales'

export type VehiclePayableRow = components['schemas']['VehiclePayableRowDto']
export type VehiclePayableDetail = components['schemas']['VehiclePayableDetailDto']
export type VehiclePayablePayment = components['schemas']['VehiclePayablePaymentDto']
export type VehiclePayablePage = components['schemas']['VehiclePayablePageDto']
export type RecordVehiclePayment = components['schemas']['RecordVehiclePayablePaymentDto']

const BASE = '/api/vehicle-purchase-payables'
const ROOT = ['vehicle-payables'] as const

export const vehiclePayableKeys = {
    all: ROOT,
    list: (params: { status: 'open' | 'all'; page: number }) => [...ROOT, 'list', params] as const,
    detail: (id: string) => [...ROOT, 'detail', id] as const,
    missingBills: (page: number) => [...ROOT, 'missing-bills', page] as const,
}

export function useVehiclePayables(params: { status: 'open' | 'all'; page: number }) {
    return useQuery({
        queryKey: vehiclePayableKeys.list(params),
        placeholderData: keepPreviousData,
        queryFn: async () => {
            const search = new URLSearchParams({ status: params.status, page: String(params.page) })
            const res = await fetchWithAuth(`${BASE}?${search}`)
            if (!res.ok) await throwHttpError(res, i18n.t('finance:vehiclePayables.loadFailed'))
            return res.json() as Promise<VehiclePayablePage>
        },
    })
}

export function useVehiclePayable(id: string | null) {
    return useQuery({
        queryKey: vehiclePayableKeys.detail(id ?? ''),
        enabled: Boolean(id),
        queryFn: async () => {
            const res = await fetchWithAuth(`${BASE}/${id}`)
            if (!res.ok) await throwHttpError(res, i18n.t('finance:vehiclePayables.loadFailed'))
            return res.json() as Promise<VehiclePayableDetail>
        },
    })
}

async function readDetail(res: Response): Promise<VehiclePayableDetail> {
    if (!res.ok) await throwHttpError(res, i18n.t('finance:vehiclePayables.saveFailed'))
    return res.json() as Promise<VehiclePayableDetail>
}

/** An offset also closes a sales invoice, so those views refresh too. */
function refreshAfterSave(queryClient: QueryClient) {
    return Promise.all([
        queryClient.invalidateQueries({ queryKey: ROOT }),
        queryClient.invalidateQueries({ queryKey: invoiceKeys.all }),
    ])
}

function postJson(url: string, body: unknown) {
    return fetchWithAuth(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    })
}

export function useRecordVehiclePayment(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...ROOT, 'pay', id],
        mutationFn: async (payment: RecordVehiclePayment) => readDetail(await postJson(`${BASE}/${id}/payments`, payment)),
        onSettled: () => refreshAfterSave(queryClient),
    })
}

/** Records the payment to the bank that financed the car; ACP moves no money. */
export function usePayVehicleBank(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...ROOT, 'pay-bank', id],
        mutationFn: async (paidAt: string) => readDetail(await postJson(`${BASE}/${id}/loan/payment`, { paidAt })),
        onSettled: () => refreshAfterSave(queryClient),
    })
}

export function useCancelVehiclePayment(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...ROOT, 'cancel-payment', id],
        mutationFn: async ({ paymentId, reason }: { paymentId: string; reason: string }) =>
            readDetail(await postJson(`${BASE}/${id}/payments/${paymentId}/cancel`, { reason })),
        onSettled: () => refreshAfterSave(queryClient),
    })
}

export function useUploadVehicleContract(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...ROOT, 'upload-contract', id],
        mutationFn: async (file: File) => {
            const form = new FormData()
            form.append('file', file, file.name)
            return readDetail(await fetchWithAuth(`${BASE}/${id}/contract`, { method: 'POST', body: form }))
        },
        onSettled: () => refreshAfterSave(queryClient),
    })
}

export async function fetchVehicleContract(id: string): Promise<Blob> {
    const res = await fetchWithAuth(`${BASE}/${id}/contract`, { cache: 'no-store' })
    if (!res.ok) await throwHttpError(res, i18n.t('finance:vehiclePayables.loadFailed'))
    return res.blob()
}
