import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import type { components } from './generated/openapi'
import { LOANER_BOOKINGS_API, loanerKeys } from './loaner-vehicles'

const SETTINGS_API = '/api/workshop/loaner-charge-settings'
const settingsKey = [...loanerKeys.all, 'charge-settings'] as const
const chargesKey = (bookingId: string) => [...loanerKeys.all, 'charges', bookingId] as const

export type LoanerChargeInput = components['schemas']['LoanerChargeInputDto']
export type LoanerChargeKind = LoanerChargeInput['kind']
export type LoanerChargeSettings = components['schemas']['LoanerChargeSettingsDto']

export function useLoanerCharges(bookingId: string | null) {
  return useQuery<components['schemas']['LoanerChargeListDto']>({
    queryKey: chargesKey(bookingId ?? ''),
    enabled: Boolean(bookingId),
    queryFn: () => fetchJsonWithAuth(`${LOANER_BOOKINGS_API}/${bookingId}/charges`, 'Failed to fetch loaner charges'),
  })
}

export function useAddLoanerCharges() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'add-charges'],
    mutationFn: ({ bookingId, charges }: { bookingId: string; charges: LoanerChargeInput[] }) =>
      fetchJsonWithAuth<components['schemas']['LoanerChargeAddedDto']>(
        `${LOANER_BOOKINGS_API}/${bookingId}/charges`,
        'Failed to add loaner charges',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ charges }) },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: loanerKeys.all }),
  })
}

export function useLoanerChargeSettings() {
  return useQuery<LoanerChargeSettings>({
    queryKey: settingsKey,
    queryFn: () => fetchJsonWithAuth(SETTINGS_API, 'Failed to fetch loaner charge settings'),
  })
}

export function useUpdateLoanerChargeSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'charge-settings'],
    mutationFn: (settings: LoanerChargeSettings) =>
      fetchJsonWithAuth<LoanerChargeSettings>(SETTINGS_API, 'Failed to save loaner charge settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      }),
    onSuccess: (saved) => queryClient.setQueryData(settingsKey, saved),
  })
}
