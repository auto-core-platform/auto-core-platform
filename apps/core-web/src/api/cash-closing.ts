import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from './generated/openapi'
import { fetchWithAuth } from './client'
import { cashBookKeys } from './cash-book'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type CashReport = components['schemas']['CashReportDto']
export type CashClosing = components['schemas']['CashClosingDto']
export type CloseCashDayInput = components['schemas']['CloseCashDayDto']
export type CorrectPaymentMethodInput = components['schemas']['CorrectPaymentMethodDto']

const closingKeys = {
  report: (siteId: string, registerId: string) => [...cashBookKeys.site(siteId, registerId), 'report'] as const,
  closings: (siteId: string, registerId: string) => [...cashBookKeys.site(siteId, registerId), 'closings'] as const,
}

const path = (siteId: string, registerId: string) => `/api/sites/${siteId}/cash-book/registers/${registerId}`

async function request(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetchWithAuth(url, init)
  if (!response.ok) await throwHttpError(response, i18n.t('finance:cashBook.failed'))
  return response
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export function useCashReport(siteId: string, registerId: string, enabled: boolean) {
  return useQuery<CashReport>({
    queryKey: closingKeys.report(siteId, registerId),
    enabled: enabled && Boolean(registerId),
    queryFn: async () => (await request(`${path(siteId, registerId)}/report`)).json(),
  })
}

/** Newest first; older closings are loaded page by page on request. */
export function useCashClosings(siteId: string, registerId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: closingKeys.closings(siteId, registerId),
    enabled: enabled && Boolean(registerId),
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const query = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''
      return (await request(`${path(siteId, registerId)}/closings${query}`)).json() as Promise<
        components['schemas']['CashClosingListDto']
      >
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

/** Also after a failure: the till may have changed meanwhile. */
function useRefreshCashBook() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: cashBookKeys.all })
}

/** Locks the register for the count; the answer is what the count is made against. */
export function useStartCount(siteId: string, registerId: string) {
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'count'],
    mutationFn: async () => (await request(`${path(siteId, registerId)}/count`, { method: 'POST' })).json() as Promise<CashReport>,
  })
}

export function useCancelCount(siteId: string, registerId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'count-cancel'],
    mutationFn: async () => {
      await request(`${path(siteId, registerId)}/count/cancel`, { method: 'POST' })
    },
    onSettled: refresh,
  })
}

export function useCloseCashDay(siteId: string, registerId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'close'],
    mutationFn: async (body: CloseCashDayInput) =>
      (await request(`${path(siteId, registerId)}/closings`, json(body))).json() as Promise<CashClosing>,
    onSettled: refresh,
  })
}

/** An own unfinished payment, cancelled in the closing step. */
export function useCancelOpenPayment(siteId: string) {
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'cancel-payment'],
    mutationFn: async (movementId: string) => {
      await request(`/api/sites/${siteId}/register-payments/${movementId}/cancel`, { method: 'POST' })
    },
  })
}

export function useExplainTerminal(siteId: string, registerId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'explain-terminal'],
    mutationFn: async ({ closingId, note }: { closingId: string; note: string }) => {
      await request(`${path(siteId, registerId)}/closings/${closingId}/terminal-explanation`, json({ note }))
    },
    onSettled: refresh,
  })
}

export function useCorrectPaymentMethod(siteId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'payment-method'],
    mutationFn: async ({ movementId, ...body }: CorrectPaymentMethodInput & { movementId: string }) => {
      await request(`/api/sites/${siteId}/cash-book/movements/${movementId}/payment-method`, json(body))
    },
    onSettled: refresh,
  })
}

export async function fetchClosingPdf(siteId: string, registerId: string, closingId: string): Promise<Blob> {
  return (await request(`${path(siteId, registerId)}/closings/${closingId}/pdf`)).blob()
}

export async function fetchReportPdf(siteId: string, registerId: string): Promise<Blob> {
  return (await request(`${path(siteId, registerId)}/report/pdf`)).blob()
}
