import { i18n } from '@/lib/i18n'
import { estimateQueryRoots } from '@/api/estimate-query-keys'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import { workshopKeys } from '@/api/workshop/keys'
import { throwHttpError } from '@/lib/error-utils'

export type WorkshopEstimate = components['schemas']['WorkshopEstimateResponseDto']
export type WorkshopEstimateVersionSummary = components['schemas']['WorkshopEstimateVersionSummaryDto']
export type WorkshopEstimateVersionDetail = components['schemas']['WorkshopEstimateVersionDetailDto']
export type WorkshopEstimateOverrunWarning = components['schemas']['WorkshopEstimateOverrunWarningDto']
export type WorkshopEstimateStatus = WorkshopEstimateVersionSummary['status']
export type WorkshopEstimateListRow = components['schemas']['WorkshopEstimateListRowDto']
export type WorkshopEstimateListPage = components['schemas']['WorkshopEstimateListPageResponseDto']

/** Filters of the estimates list (`GET /workshop/estimates`). A set status wins over the superseded rule of the API. */
export type WorkshopEstimateListFilters = {
  /** One or more statuses, comma separated: an estimate matches when it has any of them. */
  status?: string
  customerId?: string
  /** Site-local days as YYYY-MM-DD; the API needs both or none. */
  sentFrom?: string
  sentTo?: string
  /** Only approved estimates over the overrun threshold whose customer was not informed. */
  deviating?: 'true'
}

const ESTIMATE_LIST_PAGE_SIZE = 25

const WORKSHOP_API = '/api/workshop'

/** One factory for the estimate domain. Invalidating ['workshop', 'estimates'] refreshes every estimate query. */
export const workshopEstimateKeys = {
  all: estimateQueryRoots.estimates,
  lists: () => [...workshopEstimateKeys.all, 'list'] as const,
  list: (filters: WorkshopEstimateListFilters) => [...workshopEstimateKeys.all, 'list', filters] as const,
  cursorLists: () => [...workshopEstimateKeys.all, 'list', 'cursor'] as const,
  cursorList: (params: Record<string, string | undefined>) =>
    [...workshopEstimateKeys.cursorLists(), params] as const,
  cappedCount: (filters: Record<string, string | undefined>) =>
    [...workshopEstimateKeys.all, 'capped-count', filters] as const,
  order: (orderId: string) => [...workshopEstimateKeys.all, 'order', orderId] as const,
  version: (versionId: string) => [...workshopEstimateKeys.all, 'version', versionId] as const,
  declinedWork: (vehicleId: string) => [...workshopEstimateKeys.all, 'declined-work', vehicleId] as const,
  discardPreview: (versionId: string) => [...workshopEstimateKeys.all, 'discard-preview', versionId] as const,
  quoteTarget: (customerId: string, vehicleId: string) =>
    [...workshopEstimateKeys.all, 'quote-target', customerId, vehicleId] as const,
}

async function readJson<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (!response.ok) {
    await throwHttpError(response, fallbackMessage)
  }
  return (await response.json()) as T
}

/** The estimate of a workshop order (one per order, created on demand), or null. */
export async function fetchWorkshopOrderEstimate(orderId: string): Promise<WorkshopEstimate | null> {
  const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/estimates`)
  const list = await readJson<{ data: WorkshopEstimate[] }>(response, 'Kostenvoranschlag konnte nicht geladen werden.')
  return list.data[0] ?? null
}

export async function fetchWorkshopEstimateVersion(versionId: string): Promise<WorkshopEstimateVersionDetail> {
  const response = await fetchWithAuth(`${WORKSHOP_API}/estimates/${versionId}`)
  return readJson<WorkshopEstimateVersionDetail>(response, 'Version konnte nicht geladen werden.')
}

/** Work of this vehicle the customer declined on an estimate (AUT-3886). */
export function useVehicleDeclinedWork(vehicleId: string, enabled: boolean) {
  return useQuery({
    queryKey: workshopEstimateKeys.declinedWork(vehicleId),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/vehicles/${vehicleId}/declined-work`)
      return readJson<components['schemas']['WorkshopDeclinedWorkDto'][]>(response, 'Abgelehnte Arbeiten konnten nicht geladen werden.')
    },
    enabled,
  })
}

export async function fetchWorkshopEstimateListPage(
  filters: WorkshopEstimateListFilters,
  cursor: string | undefined,
): Promise<WorkshopEstimateListPage> {
  const params = new URLSearchParams({ pageSize: String(ESTIMATE_LIST_PAGE_SIZE) })
  for (const [key, value] of Object.entries({ ...filters, cursor })) {
    if (value) {
      params.set(key, value)
    }
  }
  const response = await fetchWithAuth(`${WORKSHOP_API}/estimates?${params.toString()}`)
  return readJson<WorkshopEstimateListPage>(response, 'Kostenvoranschläge konnten nicht geladen werden.')
}

export function workshopEstimatePdfPath(versionId: string): string {
  return `${WORKSHOP_API}/estimates/${versionId}/pdf`
}

/** The unsent draft as the customer will see it: a watermarked PDF. Nothing is stored. */
export async function fetchWorkshopEstimatePreview(versionId: string): Promise<Blob> {
  const response = await fetchWithAuth(`${WORKSHOP_API}/estimates/${versionId}/preview`)
  if (!response.ok) {
    await throwHttpError(response, i18n.t('workshop:estimateCard.previewError'))
  }
  return response.blob()
}

/** Polling check for the async PDF: the safe error text of the last render, or null. */
export async function fetchWorkshopEstimatePdfError(versionId: string): Promise<string | null> {
  const response = await fetchWithAuth(`${WORKSHOP_API}/estimates/${versionId}`)
  if (!response.ok) {
    return null
  }
  const version = (await response.json()) as WorkshopEstimateVersionDetail
  return version.pdf_generation_error ?? null
}

export function workshopEstimatePdfFilename(estimateNumber: string, version: number): string {
  return `kostenvoranschlag-${estimateNumber}-v${version}`.replace(/[^a-z0-9]/gi, '_').toLowerCase() + '.pdf'
}

export function useWorkshopOrderEstimate(orderId: string) {
  return useQuery({
    queryKey: workshopEstimateKeys.order(orderId),
    queryFn: () => fetchWorkshopOrderEstimate(orderId),
    enabled: Boolean(orderId),
  })
}

/** Estimates of the active site, newest first, loaded page by page with the cursor of the previous page. */
export function useWorkshopEstimateList(
  filters: WorkshopEstimateListFilters,
  options?: { enabled?: boolean },
) {
  return useInfiniteQuery({
    queryKey: workshopEstimateKeys.list(filters),
    queryFn: ({ pageParam }) => fetchWorkshopEstimateListPage(filters, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.meta.next_cursor ?? undefined,
    enabled: options?.enabled ?? true,
  })
}

/** Full version detail. Used for the live totals of a DRAFT, which the list does not carry. */
export function useWorkshopEstimateVersion(versionId: string | null) {
  return useQuery({
    queryKey: workshopEstimateKeys.version(versionId ?? ''),
    queryFn: () => fetchWorkshopEstimateVersion(versionId as string),
    enabled: Boolean(versionId),
  })
}

/** The live preview of an open draft: its total and whether it still has no work or part line (AUT-1932). */
export function draftPreviewState(version: { draft_preview?: { lines: unknown[]; totals: { total_gross: string } } | null } | undefined) {
  const preview = version?.draft_preview
  return { total: preview?.totals.total_gross ?? null, hasNoLines: preview != null && preview.lines.length === 0 }
}

/** Every estimate mutation also refreshes the estimates lists, whose rows carry status, sent date and totals. */
function invalidateEstimate(queryClient: ReturnType<typeof useQueryClient>, orderId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.lists() }),
    queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.order(orderId) }),
    queryClient.invalidateQueries({ queryKey: workshopCommunicationKeys.order(orderId) }),
    // AUT-3894: sending or deciding a version changes whether the intake approval limit still counts.
    queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) }),
  ])
}

export type CreateWorkshopEstimateInput =
  | string
  | {
      orderId: string
      overrideCustomerBlock?: boolean
      blockOverrideReason?: string
    }

export function useCreateWorkshopEstimate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: CreateWorkshopEstimateInput) => {
      const orderId = typeof input === 'string' ? input : input.orderId
      const body =
        typeof input === 'string' || !input.overrideCustomerBlock
          ? undefined
          : JSON.stringify({
              overrideCustomerBlock: true,
              blockOverrideReason: input.blockOverrideReason,
            })
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/orders/${orderId}/estimates`,
        body
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }
          : { method: 'POST' },
      )
      return readJson<WorkshopEstimate>(response, 'Kostenvoranschlag konnte nicht erstellt werden.')
    },
    onSuccess: (_estimate, input) =>
      invalidateEstimate(queryClient, typeof input === 'string' ? input : input.orderId),
  })
}

export type WorkshopEstimateQuote = components['schemas']['WorkshopEstimateQuoteResponseDto']

/** "Neuer Kostenvoranschlag": customer and vehicle in, open order and estimate out. No odometer or fuel level. */
export function useCreateWorkshopEstimateQuote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopEstimateKeys.all, 'create-quote'],
    mutationFn: async (input: { customerId: string; vehicleId: string; requested_by_customer?: boolean }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/estimates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      return readJson<WorkshopEstimateQuote>(response, 'Kostenvoranschlag konnte nicht angelegt werden.')
    },
    onSuccess: (quote) => invalidateEstimate(queryClient, quote.orderId),
  })
}

type WorkshopEstimateQuoteTarget = components['schemas']['WorkshopEstimateQuoteTargetResponseDto']

/** AUT-2843: what the create above would do. Never cached: the orders of the vehicle may have changed. */
export function useWorkshopEstimateQuoteTarget(customerId: string, vehicleId: string, enabled: boolean) {
  return useQuery({
    queryKey: workshopEstimateKeys.quoteTarget(customerId, vehicleId),
    queryFn: async (): Promise<WorkshopEstimateQuoteTarget> => {
      const params = new URLSearchParams({ customerId, vehicleId })
      const response = await fetchWithAuth(`${WORKSHOP_API}/estimates/quote-target?${params.toString()}`)
      return readJson<WorkshopEstimateQuoteTarget>(response, 'Auftrag konnte nicht geprüft werden.')
    },
    enabled: enabled && Boolean(customerId && vehicleId),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
}

/** A revision is a new DRAFT version under the same number. The sent versions stay readable. */
export function useReviseWorkshopEstimate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (orderId: string) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/estimates/revisions`, {
        method: 'POST',
      })
      return readJson<WorkshopEstimateVersionDetail>(response, 'Neue Version konnte nicht erstellt werden.')
    },
    onSuccess: (_version, orderId) => invalidateEstimate(queryClient, orderId),
  })
}

export type SendWorkshopEstimateVersionBody = Partial<components['schemas']['SendWorkshopEstimateVersionDto']>

export function useSendWorkshopEstimateVersion() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      versionId,
      notifyCustomerByEmail,
      signature,
      expectedTotalGross,
      intakeChannel,
    }: {
      orderId: string
      versionId: string
      notifyCustomerByEmail?: boolean
      /** Send with autosign (tablet or link); never together with the email flag. */
      signature?: SendWorkshopEstimateVersionBody['signature']
      /** The gross total the advisor saw; the server refuses another one. */
      expectedTotalGross?: string
      /** The answer whether the customer was in the shop (AUT-3885). */
      intakeChannel?: SendWorkshopEstimateVersionBody['intakeChannel']
    }) => {
      // Without any of these the request has no body: the advisor records the send and nothing is emailed.
      const fields: SendWorkshopEstimateVersionBody = {
        ...(signature ? { signature } : notifyCustomerByEmail ? { notifyCustomerByEmail: true } : {}),
        ...(expectedTotalGross ? { expectedTotalGross } : {}),
        ...(intakeChannel ? { intakeChannel } : {}),
      }
      const body = Object.keys(fields).length > 0 ? fields : null
      const response = await fetchWithAuth(
        `${WORKSHOP_API}/estimates/${versionId}/send`,
        body
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
          : { method: 'POST' },
      )
      return readJson<WorkshopEstimateVersionDetail>(response, 'Kostenvoranschlag konnte nicht gesendet werden.')
    },
    // A refused send may mean the shown total is outdated (AUT-3874): read it again.
    onError: (_error, { orderId }) => invalidateEstimate(queryClient, orderId),
    onSuccess: (_version, { orderId, versionId }) => {
      void queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.version(versionId) })
      return invalidateEstimate(queryClient, orderId)
    },
  })
}

export type RecordWorkshopEstimateDecisionBody = components['schemas']['RecordWorkshopEstimateDecisionDto']
export type WorkshopEstimateSelectionQuote = components['schemas']['WorkshopEstimateSelectionQuoteDto']

/** The amounts of a sent version without the declined tasks. Records nothing. */
export async function fetchWorkshopEstimateSelectionQuote(
  versionId: string,
  declinedTaskKeys: string[],
): Promise<WorkshopEstimateSelectionQuote> {
  const response = await fetchWithAuth(`${WORKSHOP_API}/estimates/${versionId}/selection-quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ declined_task_keys: declinedTaskKeys }),
  })
  return readJson<WorkshopEstimateSelectionQuote>(response, 'Die Auswahl konnte nicht berechnet werden.')
}

export type RecordWorkshopOverrunNoticeBody = components['schemas']['RecordWorkshopOverrunNoticeDto']
export type WorkshopOverrunNotice = components['schemas']['WorkshopOverrunNoticeDto']

/** Advisor-recorded decision on a sent version. The version and the order's estimate read again afterwards. */
export function useRecordWorkshopEstimateDecision() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      versionId,
      body,
    }: {
      orderId: string
      versionId: string
      body: RecordWorkshopEstimateDecisionBody
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/estimates/${versionId}/approve-advisor`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return readJson<WorkshopEstimateVersionDetail>(response, 'Bestätigung konnte nicht erfasst werden.')
    },
    onSuccess: (_version, { orderId, versionId }) => {
      void queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.version(versionId) })
      return invalidateEstimate(queryClient, orderId)
    },
  })
}

export type RevokeWorkshopEstimateDecisionBody = components['schemas']['RevokeWorkshopEstimateDecisionDto']

/** Withdraws a recorded decision (AUT-3892). Also reads again after a refusal, since someone else may have changed it. */
export function useRevokeWorkshopEstimateDecision() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopEstimateKeys.all, 'revoke-decision'],
    mutationFn: async ({
      versionId,
      body,
    }: {
      orderId: string
      versionId: string
      body: RevokeWorkshopEstimateDecisionBody
    }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/estimates/${versionId}/revoke-decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return readJson<WorkshopEstimateVersionDetail>(response, 'Entscheidung konnte nicht geändert werden.')
    },
    onSettled: (_version, _error, { orderId, versionId }) => {
      void queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.version(versionId) })
      return invalidateEstimate(queryClient, orderId)
    },
  })
}

/** The advisor informed the customer about the overrun of the approved baseline (AUT-355). */
export function useRecordWorkshopOverrunNotice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ orderId, body }: { orderId: string; body: RecordWorkshopOverrunNoticeBody }) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${orderId}/overrun/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return readJson<WorkshopOverrunNotice>(response, 'Mitteilung an den Kunden konnte nicht erfasst werden.')
    },
    onSuccess: (_notice, { orderId }) => invalidateEstimate(queryClient, orderId),
  })
}
