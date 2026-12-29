import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { fetchJsonWithAuth, throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { LOANER_BOOKINGS_API, loanerKeys } from './loaner-vehicles'

const LOANER_TERMS_API = '/api/workshop/loaner-terms'

export type LoanerProtocol = components['schemas']['LoanerProtocolResponseDto']
export type LoanerProtocolPhase = components['schemas']['SignLoanerProtocolDto']['phase']
export type SignLoanerProtocolPayload = components['schemas']['SignLoanerProtocolDto']
export type LoanerTerms = components['schemas']['LoanerTermsVersionDto']
export type LoanerTermsPayload = components['schemas']['LoanerTermsInputDto']

const protocolKey = (bookingId: string) => [...loanerKeys.all, 'protocol', bookingId] as const
const termsKey = (legalEntityId: string) => [...loanerKeys.all, 'terms', legalEntityId] as const

export function useLoanerProtocol(bookingId: string | null | undefined) {
  return useQuery({
    queryKey: protocolKey(bookingId ?? ''),
    queryFn: () =>
      fetchJsonWithAuth<LoanerProtocol>(
        `${LOANER_BOOKINGS_API}/${bookingId}/protocol`,
        i18n.t('workshop:loanerProtocol.loadFailed'),
      ),
    enabled: Boolean(bookingId),
  })
}

export function useSignLoanerProtocol(bookingId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'protocol', 'sign'],
    mutationFn: (payload: SignLoanerProtocolPayload) =>
      fetchJsonWithAuth<LoanerProtocol>(
        `${LOANER_BOOKINGS_API}/${bookingId}/signatures`,
        i18n.t('workshop:loanerProtocol.signFailed'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (protocol) => queryClient.setQueryData(protocolKey(bookingId), protocol),
  })
}

export async function fetchLoanerProtocolPdf(bookingId: string, phase: LoanerProtocolPhase): Promise<Blob> {
  const res = await fetchWithAuth(`${LOANER_BOOKINGS_API}/${bookingId}/signatures/${phase}/pdf`)
  if (!res.ok) {
    await throwApiResponseError(res, i18n.t('workshop:loanerProtocol.pdfFailed'))
  }
  return res.blob()
}

export function useLoanerTerms(legalEntityId: string) {
  return useQuery({
    queryKey: termsKey(legalEntityId),
    queryFn: () =>
      fetchJsonWithAuth<{ current: LoanerTerms | null }>(
        `${LOANER_TERMS_API}?legalEntityId=${encodeURIComponent(legalEntityId)}`,
        i18n.t('settings:legalEntities.loanerTerms.loadFailed'),
      ),
  })
}

export function useApproveLoanerTerms() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['loaner', 'terms', 'approve'],
    mutationFn: (payload: LoanerTermsPayload) =>
      fetchJsonWithAuth<{ current: LoanerTerms | null }>(
        LOANER_TERMS_API,
        i18n.t('settings:legalEntities.loanerTerms.saveFailed'),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: (result, payload) => queryClient.setQueryData(termsKey(payload.legalEntityId), result),
  })
}
