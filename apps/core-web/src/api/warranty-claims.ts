import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { generateAndDownloadPdfBlob } from '@/lib/async-pdf'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import { invoiceKeys } from './sales'
import { workshopKeys } from './workshop/keys'
import type {
  CreateWarrantyClaimPayload,
  UpdateWarrantyClaimPayload,
  WarrantyClaim,
  WarrantyClaimListResponse,
  WarrantyClaimStatus,
  WarrantyClaimType,
} from './types'

const WORKSHOP_API = '/api/workshop'

export const warrantyClaimKeys = {
  all: ['warranty-claims'] as const,
  lists: (orderId: string) => [...warrantyClaimKeys.all, 'list', orderId] as const,
  list: (orderId: string, status?: WarrantyClaimStatus) =>
    [...warrantyClaimKeys.lists(orderId), status ?? 'all'] as const,
  details: (orderId: string) => [...warrantyClaimKeys.all, 'detail', orderId] as const,
  detail: (orderId: string, claimId: string) => [...warrantyClaimKeys.details(orderId), claimId] as const,
}

/** AUT-4231: the list over all orders. Outside `lists(orderId)`, so a write has to refresh it on its own. */
export const warrantyClaimOverviewKeys = {
  all: [...warrantyClaimKeys.all, 'overview'] as const,
  list: (statuses: string) => [...warrantyClaimOverviewKeys.all, statuses] as const,
}

function invalidateOverview(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: warrantyClaimOverviewKeys.all })
}

/** AUT-4228: a claim names its invoices, so billing an order makes its cached claims stale. */
export function invalidateOrderWarrantyClaims(queryClient: QueryClient, orderId: string) {
  void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.lists(orderId) })
  void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.details(orderId) })
}

const claimsUrl = (orderId: string) => `${WORKSHOP_API}/orders/${orderId}/warranty-claims`

async function readErrorMessage(response: Response, fallback: string): Promise<Error> {
  return parseHttpError(response, fallback)
}

export async function fetchWarrantyClaims(
  orderId: string,
  status?: WarrantyClaimStatus,
): Promise<WarrantyClaimListResponse> {
  const query = status ? `?status=${encodeURIComponent(status)}` : ''
  const response = await fetchWithAuth(`${claimsUrl(orderId)}${query}`)
  if (!response.ok) throw await readErrorMessage(response, 'Failed to load warranty claims')
  return response.json() as Promise<WarrantyClaimListResponse>
}

export async function fetchWarrantyClaim(orderId: string, claimId: string): Promise<WarrantyClaim> {
  const response = await fetchWithAuth(`${claimsUrl(orderId)}/${claimId}`)
  if (!response.ok) throw await readErrorMessage(response, 'Failed to load warranty claim')
  return response.json() as Promise<WarrantyClaim>
}

export function createWarrantyClaim(
  orderId: string,
  payload: CreateWarrantyClaimPayload,
  idempotencyKey?: string,
): Promise<WarrantyClaim> {
  return withTimeout(
    WARRANTY_CLAIM_SAVE_TIMEOUT_MS,
    'The claim creation timed out. It may still have been created, so check the claim list before creating another.',
    async (signal) => {
      const response = await fetchWithAuth(claimsUrl(orderId), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // The API creates one claim per key, however often the request arrives.
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify(payload),
        signal,
      })
      if (!response.ok) throw await readErrorMessage(response, 'Failed to create warranty claim')
      return (await response.json()) as WarrantyClaim
    },
  )
}

/** A save that does not answer in this time fails, so the editor and its decision dialog never wait forever. */
export const WARRANTY_CLAIM_SAVE_TIMEOUT_MS = 30_000

/**
 * Runs a request that gives up after `ms`. The timer covers the whole call, including the token lookup that
 * runs before fetch and the body read, so a request that never settles cannot keep the editor busy.
 */
function withTimeout<T>(
  ms: number,
  timeoutMessage: string,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException(timeoutMessage, 'TimeoutError')
      controller.abort(error)
      reject(error)
    }, ms)
  })
  return Promise.race([run(controller.signal), timedOut]).finally(() => clearTimeout(timer))
}

export function updateWarrantyClaim(
  orderId: string,
  claimId: string,
  payload: UpdateWarrantyClaimPayload,
): Promise<WarrantyClaim> {
  return withTimeout(
    WARRANTY_CLAIM_SAVE_TIMEOUT_MS,
    'The save timed out. It may still have been saved, so reload the claim to check.',
    async (signal) => {
      const response = await fetchWithAuth(`${claimsUrl(orderId)}/${claimId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      })
      if (!response.ok) throw await readErrorMessage(response, 'Failed to save warranty claim')
      return (await response.json()) as WarrantyClaim
    },
  )
}

/** The server renders the PDF within 15 seconds. The download gives up after this long, so Print cannot stay busy. */
export const WARRANTY_CLAIM_PDF_TIMEOUT_MS = 45_000

export async function fetchWarrantyClaimPdfGenerationError(
  orderId: string,
  claimId: string,
): Promise<string | null> {
  const response = await fetchWithAuth(`${claimsUrl(orderId)}/${claimId}`)
  if (!response.ok) {
    return null
  }
  const claim = (await response.json()) as WarrantyClaim
  return claim.pdfGenerationError ?? null
}

export function downloadWarrantyClaimPdf(
  orderId: string,
  claimId: string,
  options?: { signal?: AbortSignal },
): Promise<Blob> {
  const pdfUrl = `${claimsUrl(orderId)}/${claimId}/pdf`
  return withTimeout(
    WARRANTY_CLAIM_PDF_TIMEOUT_MS,
    'The PDF took too long to generate. Try again.',
    async (signal) =>
      generateAndDownloadPdfBlob({
        postUrl: pdfUrl,
        getUrl: pdfUrl,
        signal: options?.signal ?? signal,
        timeoutMs: WARRANTY_CLAIM_PDF_TIMEOUT_MS,
        timeoutErrorMessage: 'The PDF took too long to generate. Try again.',
        errorFallbackMessage: 'Failed to generate the claim PDF',
        checkGenerationFailed: () =>
          fetchWarrantyClaimPdfGenerationError(orderId, claimId),
      }),
  )
}

export function useWarrantyClaims(orderId: string, status?: WarrantyClaimStatus) {
  return useQuery({
    queryKey: warrantyClaimKeys.list(orderId, status),
    queryFn: () => fetchWarrantyClaims(orderId, status),
    enabled: Boolean(orderId),
  })
}

export function useWarrantyClaim(orderId: string, claimId: string | null) {
  return useQuery({
    queryKey: warrantyClaimKeys.detail(orderId, claimId ?? ''),
    queryFn: () => fetchWarrantyClaim(orderId, claimId ?? ''),
    enabled: Boolean(orderId && claimId),
  })
}

/**
 * A new draft joins the cached lists it belongs to at once, so the caller can select it without waiting for a
 * list read. The read still follows, to pick up the server's view.
 */
function addToCachedClaimLists(queryClient: QueryClient, orderId: string, claim: WarrantyClaim) {
  queryClient.setQueryData(warrantyClaimKeys.detail(orderId, claim.id), claim)
  queryClient.setQueriesData<WarrantyClaimListResponse>(
    {
      queryKey: warrantyClaimKeys.lists(orderId),
      predicate: (query) => {
        const filter = query.queryKey[query.queryKey.length - 1]
        return filter === 'all' || filter === claim.status
      },
    },
    (old) => {
      if (!old || old.data.some((item) => item.id === claim.id)) return old
      const total = old.meta.total ?? old.data.length
      // The server lists claims oldest first, so the new draft goes at the end.
      return { data: [...old.data, claim], meta: { total: total + 1 } }
    },
  )
}

export function useCreateWarrantyClaim() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      orderId,
      payload,
      idempotencyKey,
    }: {
      orderId: string
      payload: CreateWarrantyClaimPayload
      idempotencyKey?: string
    }) => createWarrantyClaim(orderId, payload, idempotencyKey),
    onSuccess: (claim, { orderId }) => {
      invalidateOverview(queryClient)
      addToCachedClaimLists(queryClient, orderId, claim)
      void queryClient.invalidateQueries({ queryKey: workshopKeys.orderCostBearers(orderId) })
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.lists(orderId) })
    },
    // A create that failed on the way back may still have been applied, so the list is read again.
    onError: (_error, { orderId }) => {
      invalidateOverview(queryClient)
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.lists(orderId) })
    },
  })
}

export function useUpdateWarrantyClaim() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      orderId,
      claimId,
      payload,
    }: {
      orderId: string
      claimId: string
      payload: UpdateWarrantyClaimPayload
    }) => updateWarrantyClaim(orderId, claimId, payload),
    onSuccess: (claim, { orderId, claimId }) => {
      invalidateOverview(queryClient)
      // AUT-4228: the invoice shows the claim's manufacturer reference.
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
      queryClient.setQueryData(warrantyClaimKeys.detail(orderId, claimId), claim)
      void queryClient.invalidateQueries({ queryKey: workshopKeys.orderCostBearers(orderId) })
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.lists(orderId) })
    },
    // A save that failed may still have been applied, and a timeout does not say whether it was. The
    // claim is read again instead of trusting the cache.
    onError: (_error, { orderId, claimId }) => {
      invalidateOverview(queryClient)
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.detail(orderId, claimId) })
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.lists(orderId) })
    },
  })
}

function postClaimStep(
  orderId: string,
  claimId: string,
  step: 'refile' | 'revert-decision',
  body?: { type: WarrantyClaimType },
): Promise<WarrantyClaim> {
  return withTimeout(
    WARRANTY_CLAIM_SAVE_TIMEOUT_MS,
    'The request timed out. It may still have been applied, so reload the claim list to check.',
    async (signal) => {
      const response = await fetchWithAuth(`${claimsUrl(orderId)}/${claimId}/${step}`, {
        method: 'POST',
        ...(body
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
        signal,
      })
      if (!response.ok) throw await readErrorMessage(response, 'Failed to update warranty claim')
      return (await response.json()) as WarrantyClaim
    },
  )
}

/** AUT-4234: files a rejected claim again; returns the new draft. */
export function useRefileWarrantyClaim() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-claim', 'refile'],
    mutationFn: ({ orderId, claimId, type }: { orderId: string; claimId: string; type: WarrantyClaimType }) =>
      postClaimStep(orderId, claimId, 'refile', { type }),
    onSuccess: (claim, { orderId }) => {
      addToCachedClaimLists(queryClient, orderId, claim)
      invalidateAfterClaimStep(queryClient, orderId)
    },
    // A lost answer does not say whether the claim was filed again.
    onError: (_error, { orderId }) => invalidateAfterClaimStep(queryClient, orderId),
  })
}

/** AUT-4234: takes a wrongly recorded decision back. */
export function useRevertWarrantyClaimDecision() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-claim', 'revert-decision'],
    mutationFn: ({ orderId, claimId }: { orderId: string; claimId: string }) =>
      postClaimStep(orderId, claimId, 'revert-decision'),
    onSuccess: (claim, { orderId, claimId }) => {
      queryClient.setQueryData(warrantyClaimKeys.detail(orderId, claimId), claim)
      invalidateAfterClaimStep(queryClient, orderId)
    },
    onError: (_error, { orderId }) => invalidateAfterClaimStep(queryClient, orderId),
  })
}

function invalidateAfterClaimStep(queryClient: QueryClient, orderId: string) {
  invalidateOrderWarrantyClaims(queryClient, orderId)
  invalidateOverview(queryClient)
  void queryClient.invalidateQueries({ queryKey: invoiceKeys.all })
  void queryClient.invalidateQueries({ queryKey: workshopKeys.orderCostBearers(orderId) })
}

export function deleteWarrantyClaim(orderId: string, claimId: string): Promise<void> {
  return withTimeout(
    WARRANTY_CLAIM_SAVE_TIMEOUT_MS,
    'The deletion timed out. Reload the claim list to check.',
    async (signal) => {
      const response = await fetchWithAuth(`${claimsUrl(orderId)}/${claimId}`, { method: 'DELETE', signal })
      if (!response.ok) throw await readErrorMessage(response, 'Failed to delete warranty claim')
    },
  )
}

export function useDeleteWarrantyClaim() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['warranty-claim', 'delete'],
    mutationFn: ({ orderId, claimId }: { orderId: string; claimId: string }) =>
      deleteWarrantyClaim(orderId, claimId),
    onSuccess: (_result, { orderId, claimId }) => {
      invalidateOverview(queryClient)
      // The draft leaves the cached lists at once, so the page moves on without waiting for a list read.
      queryClient.setQueriesData<WarrantyClaimListResponse>(
        { queryKey: warrantyClaimKeys.lists(orderId) },
        (old) => {
          if (!old?.data.some((item) => item.id === claimId)) return old
          const data = old.data.filter((item) => item.id !== claimId)
          return { data, meta: { total: data.length } }
        },
      )
      queryClient.removeQueries({ queryKey: warrantyClaimKeys.detail(orderId, claimId) })
      // Deleting a re-filed draft reopens the claim it came from (AUT-4234).
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.details(orderId) })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.orderCostBearers(orderId) })
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.lists(orderId) })
    },
    // A refused or lost delete: read again what the server holds.
    onError: (_error, { orderId, claimId }) => {
      invalidateOverview(queryClient)
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.detail(orderId, claimId) })
      void queryClient.invalidateQueries({ queryKey: warrantyClaimKeys.lists(orderId) })
    },
  })
}
