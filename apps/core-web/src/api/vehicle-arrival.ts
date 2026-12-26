import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import { vehicleStockKeys } from './vehicle-stock'

const ARRIVAL_API = '/api/vehicle-arrival-checks'

export type ArrivalOrigin = 'DELIVERY' | 'TRADE_IN' | 'TRANSFER'

export type ArrivalCandidate = {
  id: string
  vin: string | null
  make: string
  model: string
  plate: string | null
  mileage: number | null
  trade_in: boolean
  ordered_options: { label_de: string; label_en: string }[]
}

export type ArrivalDamageInput = { place: string; note?: string; photo_data_url?: string }

export type CreateArrivalCheckInput = {
  client_request_id: string
  vehicle_id: string
  origin?: ArrivalOrigin
  carrier_vendor_id?: string
  mileage?: number
  key_count?: number
  papers_present?: boolean
  missing_items?: string[]
  damages?: ArrivalDamageInput[]
  driver_name?: string
  signature_data_url?: string
}

export type ArrivalCheck = {
  id: string
  origin: ArrivalOrigin
  has_findings: boolean
  cleared_at: string | null
  missing_items: string[]
  repair_workshop_order_id: string | null
  createdAt: string
  damages: { id: string; place: string; note: string | null }[]
}

export type VehicleArrivalState = { delivery_blocked: boolean; checks: ArrivalCheck[] }

export type TransportClaim = {
  id: string
  against: 'CARRIER' | 'MANUFACTURER'
  status: 'OPEN' | 'CLOSED'
  vendor_id: string | null
  vendor: { id: string; name: string; claim_follow_up_days: number | null } | null
  reported_on: string | null
  claim_number: string | null
  expected_amount: string | null
  refund_amount: string | null
  refund_ledger_entry_id: string | null
  follow_up_on: string | null
  repair_cost: string | null
  difference: string | null
  check: {
    id: string
    missing_items: string[]
    damages: { id: string; place: string; has_photo: boolean }[]
    vehicle: { id: string; vin: string | null; make: string; model: string; plate: string | null }
  }
}

export type TransportClaimPage = {
  data: TransportClaim[]
  meta: { total: number; page: number; limit: number; pageCount: number }
}

export type UpdateTransportClaimInput = {
  vendor_id?: string | null
  reported_on?: string | null
  claim_number?: string | null
  expected_amount?: number | null
  follow_up_on?: string | null
  carrier_follow_up_days?: number
  status?: 'OPEN' | 'CLOSED'
}

export const vehicleArrivalKeys = {
  all: ['vehicle-arrival'] as const,
  candidates: (search: string) => [...vehicleArrivalKeys.all, 'candidates', search] as const,
  vehicle: (vehicleId: string) => [...vehicleArrivalKeys.all, 'vehicle', vehicleId] as const,
  claims: () => [...vehicleArrivalKeys.all, 'claims'] as const,
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetchWithAuth(url, init)
  if (!response.ok) await throwApiResponseError(response, `Request failed (${response.status})`)
  return (await response.json()) as T
}

function jsonRequest<T>(method: 'POST' | 'PATCH', url: string, body?: unknown): Promise<T> {
  return request<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
}

function refresh(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: vehicleArrivalKeys.all })
  queryClient.invalidateQueries({ queryKey: vehicleStockKeys.all })
}

export function useArrivalCandidates(search: string) {
  return useQuery({
    queryKey: vehicleArrivalKeys.candidates(search),
    queryFn: () =>
      request<ArrivalCandidate[]>(`${ARRIVAL_API}/candidates?search=${encodeURIComponent(search)}`),
  })
}

export function useVehicleArrivalState(vehicleId: string) {
  return useQuery({
    queryKey: vehicleArrivalKeys.vehicle(vehicleId),
    enabled: vehicleId !== '',
    queryFn: () => request<VehicleArrivalState>(`${ARRIVAL_API}/vehicle/${vehicleId}`),
  })
}

export function useTransportClaims() {
  return useInfiniteQuery({
    queryKey: vehicleArrivalKeys.claims(),
    queryFn: ({ pageParam }) => request<TransportClaimPage>(`${ARRIVAL_API}/claims?status=OPEN&page=${pageParam}`),
    initialPageParam: 1,
    getNextPageParam: ({ meta }) => (meta.page < meta.pageCount ? meta.page + 1 : undefined),
  })
}

export const fetchDamagePhoto = (damageId: string) =>
  request<{ photo_data_url: string }>(`${ARRIVAL_API}/damages/${damageId}/photo`)

export function useCreateArrivalCheck() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleArrivalKeys.all, 'create'],
    // The page shows the lost network itself and sends again; a paused mutation would look like a hanging save.
    networkMode: 'always',
    mutationFn: (input: CreateArrivalCheckInput) => jsonRequest<ArrivalCheck>('POST', ARRIVAL_API, input),
    onSuccess: () => refresh(queryClient),
  })
}

export function useClearArrivalCheck() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleArrivalKeys.all, 'clear'],
    mutationFn: (checkId: string) => jsonRequest<ArrivalCheck>('POST', `${ARRIVAL_API}/${checkId}/clear`),
    onSuccess: () => refresh(queryClient),
  })
}

export function useLinkArrivalRepairOrder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleArrivalKeys.all, 'link-repair-order'],
    mutationFn: ({ checkId, workshopOrderId }: { checkId: string; workshopOrderId: string }) =>
      jsonRequest<ArrivalCheck>('POST', `${ARRIVAL_API}/${checkId}/repair-order`, {
        workshop_order_id: workshopOrderId,
      }),
    onSuccess: () => refresh(queryClient),
  })
}

export function useUpdateTransportClaim() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleArrivalKeys.all, 'update-claim'],
    mutationFn: ({ claimId, input }: { claimId: string; input: UpdateTransportClaimInput }) =>
      jsonRequest<TransportClaim>('PATCH', `${ARRIVAL_API}/claims/${claimId}`, input),
    onSuccess: () => refresh(queryClient),
  })
}

export function useRecordClaimRefund() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...vehicleArrivalKeys.all, 'claim-refund'],
    mutationFn: ({ claimId, amount, receivedOn }: { claimId: string; amount: number; receivedOn: string }) =>
      jsonRequest<TransportClaim>('POST', `${ARRIVAL_API}/claims/${claimId}/refund`, {
        amount,
        received_on: receivedOn,
      }),
    onSuccess: () => refresh(queryClient),
  })
}
