import { useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components, paths } from './generated/openapi'
import { fetchWithAuth } from './client'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type CashBook = components['schemas']['CashBookDto']
export type CashBookEntry = components['schemas']['CashBookEntryDto']
export type CashSafeEntry = components['schemas']['CashSafeEntryDto']
export type CashApproval = components['schemas']['CashApprovalDto']
export type EarlierOldDocument = components['schemas']['EarlierOldDocumentDto']
export type OldPaymentInput = components['schemas']['OldPaymentDto']
export type OldPayoutInput = components['schemas']['OldPayoutDto']

export const cashBookKeys = {
  all: ['cash-book'] as const,
  site: (siteId: string, registerId: string) => ['cash-book', siteId, registerId] as const,
  approvals: (siteId: string, registerId: string) => ['cash-book', siteId, registerId, 'approvals'] as const,
  older: (siteId: string, registerId: string, list: string, after: string | null) =>
    ['cash-book', siteId, registerId, 'older', list, after] as const,
}

const path = (siteId: string) => `/api/sites/${siteId}/cash-book`
const registerPath = (siteId: string, registerId: string) => `${path(siteId)}/registers/${registerId}`
const accessPath = (siteId: string, registerId: string) => `/api/sites/${siteId}/cash-registers/${registerId}`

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

export function useCashBook(siteId: string | undefined, registerId: string) {
  return useQuery<CashBook>({
    queryKey: cashBookKeys.site(siteId ?? '', registerId),
    enabled: Boolean(siteId),
    queryFn: async () =>
      (await request(`${path(siteId!)}${registerId ? `?registerId=${encodeURIComponent(registerId)}` : ''}`)).json(),
  })
}

/**
 * Older rows of one cash book list, loaded on request. `after` is the cursor of the first page: after a
 * booking it moves, and the older pages start again from there.
 */
export function useOlderCashRows<L extends 'entries' | 'safeEntries'>(
  siteId: string,
  registerId: string,
  list: L,
  after: string | null,
) {
  const [wanted, setWanted] = useState<string | null>(null)
  const older = useInfiniteQuery({
    queryKey: cashBookKeys.older(siteId, registerId, list, after),
    enabled: after !== null && wanted === after,
    initialPageParam: after ?? '',
    queryFn: async ({ pageParam }) => {
      const query = new URLSearchParams({ [list === 'entries' ? 'entriesCursor' : 'safeCursor']: pageParam })
      if (registerId) query.set('registerId', registerId)
      const book = (await (await request(`${path(siteId)}?${query}`)).json()) as CashBook
      return {
        rows: book[list] as CashBook[L][number][],
        nextCursor: (list === 'entries' ? book.entriesNextCursor : book.safeEntriesNextCursor) ?? null,
      }
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
  return {
    rows: older.data?.pages.flatMap((page) => page.rows) ?? [],
    hasMore: after !== null && (older.data ? older.hasNextPage : true),
    loading: older.isFetching,
    failed: older.isError,
    loadMore: () => {
      if (older.data) void older.fetchNextPage()
      else if (older.isError) void older.refetch()
      else setWanted(after)
    },
  }
}

/** Also after a failure: a movement may already be booked or a request recorded. */
function useRefreshCashBook() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: cashBookKeys.all })
}

/** A segment the API really has: a wrong one becomes `never` and no longer compiles. */
type RegisterRoute<S extends string> =
  `/api/sites/{siteId}/cash-book/registers/{registerId}/${S}` extends keyof paths ? S : never

export type MovementRequest =
  | { kind: RegisterRoute<'transfers'>; body: components['schemas']['CashTransferDto'] }
  | {
      kind: RegisterRoute<'expenses'>
      body: Omit<components['schemas']['CashExpenseUploadDto'], 'voucher'>
      voucher: File
    }
  | { kind: RegisterRoute<'other-income'>; body: components['schemas']['CashOtherIncomeDto'] }
  | { kind: RegisterRoute<'private-movements'>; body: components['schemas']['CashPrivateMovementDto'] }

function movementInit(movement: MovementRequest): RequestInit {
  if (movement.kind !== 'expenses') return json(movement.body)
  const form = new FormData()
  for (const [key, value] of Object.entries(movement.body)) if (value !== undefined) form.append(key, String(value))
  form.append('voucher', movement.voucher)
  return { method: 'POST', body: form }
}

export function useBookCashMovement(siteId: string, registerId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'movement'],
    mutationFn: async (movement: MovementRequest) =>
      (await request(`${registerPath(siteId, registerId)}/${movement.kind}`, movementInit(movement))).json() as Promise<
        components['schemas']['CashMovementResultDto']
      >,
    onSettled: refresh,
  })
}

export type OldDocumentRequest =
  | { kind: 'old-payments'; body: OldPaymentInput }
  | { kind: 'old-payouts'; body: OldPayoutInput }

export function useBookOldDocument(siteId: string, registerId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'old-document'],
    mutationFn: async ({ kind, body }: OldDocumentRequest) =>
      (await request(`${registerPath(siteId, registerId)}/${kind}`, json(body))).json() as Promise<
        components['schemas']['CashMovementResultDto']
      >,
    onSettled: refresh,
  })
}

export async function findEarlierOldDocument(
  siteId: string,
  kind: 'payment' | 'payout',
  number: string,
): Promise<EarlierOldDocument | null> {
  const query = new URLSearchParams({ kind, number }).toString()
  const body = (await (await request(`${path(siteId)}/old-documents?${query}`)).json()) as
    components['schemas']['OldDocumentCheckDto']
  return body.earlier ?? null
}

export async function fetchRegisterEntry(siteId: string, movementId: string) {
  return (await request(`/api/sites/${siteId}/register-payments/${movementId}`)).json() as Promise<
    components['schemas']['RegisterPaymentDto']
  >
}

export async function fetchVoucher(siteId: string, movementId: string): Promise<Blob> {
  return (await request(`${path(siteId)}/movements/${movementId}/voucher`)).blob()
}

export type SafeRequest =
  | { kind: 'bank-deposits'; body: components['schemas']['SafeBankDepositDto'] }
  | { kind: 'counts'; body: components['schemas']['SafeCountDto'] }

export function useBookSafe(siteId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'safe'],
    mutationFn: async ({ kind, body }: SafeRequest) => {
      await request(`${path(siteId)}/safe/${kind}`, json(body))
    },
    onSettled: refresh,
  })
}

export function useCorrectCashEntry(siteId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'correct'],
    mutationFn: async (input: { movementId: string; idempotencyKey: string; reason: string }) => {
      await request(
        `/api/sites/${siteId}/register-payments/${input.movementId}/correct`,
        json({ idempotencyKey: input.idempotencyKey, reason: input.reason }),
      )
    },
    onSettled: refresh,
  })
}

/** Asks whether the expense may be booked; above the limit this records a request for a second person. */
export function useRequestExpenseClearance(siteId: string, registerId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'clearance'],
    mutationFn: async (amount: number) =>
      (await request(`${accessPath(siteId, registerId)}/clearances/expense`, json({ amount }))).json() as Promise<
        components['schemas']['CashClearanceDto']
      >,
    onSettled: refresh,
  })
}

export function useCashApprovals(siteId: string, registerId: string, enabled: boolean) {
  return useQuery<components['schemas']['CashApprovalPageDto']>({
    queryKey: cashBookKeys.approvals(siteId, registerId),
    enabled: enabled && Boolean(registerId),
    queryFn: async () => (await request(`${accessPath(siteId, registerId)}/approvals`)).json(),
  })
}

export function useConfirmCashApproval(siteId: string, registerId: string) {
  const refresh = useRefreshCashBook()
  return useMutation({
    mutationKey: [...cashBookKeys.all, 'confirm-approval'],
    mutationFn: async (approvalId: string) => {
      await request(`${accessPath(siteId, registerId)}/approvals/${approvalId}/confirm`, { method: 'POST' })
    },
    onSettled: refresh,
  })
}
