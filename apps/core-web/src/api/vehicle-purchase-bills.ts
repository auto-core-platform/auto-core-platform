import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vehiclePayableKeys, type VehiclePayableDetail } from './vehicle-payables'

export type MissingVehicleBillPage = components['schemas']['MissingVehicleBillPageDto']
export type VehicleBillDecision = 'ACCEPTED' | 'COMPLAINT'
export type EnterVehicleBill = {
    invoiceNumber: string
    invoiceDate: string
    net: number
    vat: number
    decision: VehicleBillDecision
    file: File
}

const BASE = '/api/vehicle-purchase-bills'

export function useMissingVehicleBills(page: number, enabled: boolean) {
    return useQuery({
        queryKey: vehiclePayableKeys.missingBills(page),
        enabled,
        placeholderData: keepPreviousData,
        queryFn: async () => {
            const res = await fetchWithAuth(`${BASE}/missing?page=${page}`)
            if (!res.ok) await throwHttpError(res, i18n.t('finance:vehiclePayables.bill.listFailed'))
            return res.json() as Promise<MissingVehicleBillPage>
        },
    })
}

export function useEnterVehicleBill(id: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: [...vehiclePayableKeys.all, 'enter-bill', id],
        mutationFn: async ({ file, ...fields }: EnterVehicleBill) => {
            const form = new FormData()
            for (const [key, value] of Object.entries(fields)) form.append(key, String(value))
            form.append('file', file, file.name)
            const res = await fetchWithAuth(`${BASE}/${id}`, { method: 'POST', body: form })
            if (!res.ok) await throwHttpError(res, i18n.t('finance:vehiclePayables.saveFailed'))
            return res.json() as Promise<VehiclePayableDetail>
        },
        onSettled: () => queryClient.invalidateQueries({ queryKey: vehiclePayableKeys.all }),
    })
}

export async function fetchVehicleBill(id: string): Promise<Blob> {
    const res = await fetchWithAuth(`${BASE}/${id}/document`, { cache: 'no-store' })
    if (!res.ok) await throwHttpError(res, i18n.t('finance:vehiclePayables.loadFailed'))
    return res.blob()
}
