import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { vehiclePayableKeys } from './vehicle-payables'
import { vehicleStockKeys } from './vehicle-stock'

export type VehicleLoanView = components['schemas']['VehicleLoanViewDto']
export type SaveVehicleLoan = components['schemas']['SaveVehicleLoanDto']

export const vehicleLoanKeys = {
    all: ['vehicle-loan'] as const,
    detail: (purchaseId: string) => ['vehicle-loan', purchaseId] as const,
}

const base = (purchaseId: string) => `/api/vehicle-purchases/${encodeURIComponent(purchaseId)}/loan`

async function readView(response: Response): Promise<VehicleLoanView> {
    if (!response.ok) await throwHttpError(response, i18n.t('vehicleStock:loan.saveFailed'))
    return response.json() as Promise<VehicleLoanView>
}

export function useVehicleLoan(purchaseId: string | null | undefined) {
    return useQuery({
        queryKey: vehicleLoanKeys.detail(purchaseId ?? ''),
        enabled: Boolean(purchaseId),
        queryFn: async () => {
            const response = await fetchWithAuth(base(purchaseId!))
            if (!response.ok) await throwHttpError(response, i18n.t('vehicleStock:loan.loadFailed'))
            return response.json() as Promise<VehicleLoanView>
        },
    })
}

/** The split moves the amount due of a sale and the payable, so both refresh. */
function refreshAfterChange(queryClient: QueryClient) {
    return Promise.all([
        queryClient.invalidateQueries({ queryKey: vehicleLoanKeys.all }),
        queryClient.invalidateQueries({ queryKey: vehiclePayableKeys.all }),
        queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all }),
    ])
}

function useLoanMutation<TInput>(name: string, purchaseId: string, request: (input: TInput) => Promise<Response>) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: ['vehicle-loan', name, purchaseId],
        mutationFn: async (input: TInput) => readView(await request(input)),
        onSettled: () => refreshAfterChange(queryClient),
    })
}

const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
})

export function useSaveVehicleLoan(purchaseId: string) {
    return useLoanMutation('save', purchaseId, (loan: SaveVehicleLoan) => fetchWithAuth(base(purchaseId), json('PUT', loan)))
}

export function useRemoveVehicleLoan(purchaseId: string) {
    return useLoanMutation('remove', purchaseId, () => fetchWithAuth(base(purchaseId), { method: 'DELETE' }))
}

export function useReceiveLoanPapers(purchaseId: string) {
    return useLoanMutation('papers', purchaseId, (receivedOn: string) =>
        fetchWithAuth(`${base(purchaseId)}/papers`, json('POST', { receivedOn })),
    )
}

export function useUploadLoanLetter(purchaseId: string) {
    return useLoanMutation('letter', purchaseId, (file: File) => {
        const form = new FormData()
        form.append('file', file, file.name)
        return fetchWithAuth(`${base(purchaseId)}/letter`, { method: 'POST', body: form })
    })
}

export async function fetchLoanLetter(purchaseId: string): Promise<Blob> {
    const response = await fetchWithAuth(`${base(purchaseId)}/letter`, { cache: 'no-store' })
    if (!response.ok) await throwHttpError(response, i18n.t('vehicleStock:loan.loadFailed'))
    return response.blob()
}
