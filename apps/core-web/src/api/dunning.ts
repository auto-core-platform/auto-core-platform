import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useScopeContextDigest } from '@/auth/use-scope-context-digest'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { receivablesKeys } from './receivables'

type Schemas = components['schemas']
export type DunningProposal = Schemas['DunningProposalDto']
export type DunningProposalNotice = Schemas['DunningProposalNoticeDto']
export type DunningApproval = Schemas['DunningApprovalDto']
export type DunningNotice = Schemas['DunningNoticeRecordDto']
export type DunningChannel = Schemas['SendDunningNoticeDto']['channel']
export type DunningSettings = Schemas['DunningSettingsResponseDto']
export type DunningSettingsInput = Schemas['UpdateDunningSettingsDto']
export type DunningBlock = Schemas['DunningBlockStateDto']
export type DunningBlockInput = Schemas['SetDunningBlockDto']
export type DunningBlockReason = NonNullable<DunningBlock['reason']>

/** Whose block or history is meant. */
export type DunningSubject = { kind: 'invoice' | 'customer'; id: string }

export const DUNNING_CHANNELS: readonly DunningChannel[] = ['POST', 'IN_PERSON', 'EXTERNAL_EMAIL', 'ACP_EMAIL']
export const DUNNING_BLOCK_REASONS: readonly DunningBlockReason[] = ['COMPLAINT', 'INSTALMENT_AGREEMENT', 'OTHER']

const BASE = '/api/finance/dunning'
const BLOCKS = '/api/dunning'

export const dunningKeys = {
  all: ['dunning'] as const,
  settings: () => [...dunningKeys.all, 'settings'] as const,
  proposal: (legalEntityId: string, digest: string | undefined) =>
    [...dunningKeys.all, 'proposal', legalEntityId, digest ?? 'default'] as const,
  notices: (subject: DunningSubject | undefined, digest: string | undefined) =>
    [...dunningKeys.all, 'notices', subject?.kind ?? 'recent', subject?.id ?? '', digest ?? 'default'] as const,
  block: (subject: DunningSubject, digest: string | undefined) =>
    [...dunningKeys.all, 'block', subject.kind, subject.id, digest ?? 'default'] as const,
}

type FailureKey =
  | 'finance:dunning.approve.failed'
  | 'finance:dunning.approve.undoFailed'
  | 'finance:dunning.block.loadFailed'
  | 'finance:dunning.block.saveFailed'
  | 'finance:dunning.notices.cancelFailed'
  | 'finance:dunning.notices.loadFailed'
  | 'finance:dunning.notices.pdfFailed'
  | 'finance:dunning.notices.sendFailed'
  | 'finance:dunning.proposal.loadFailed'
  | 'finance:dunning.settings.loadFailed'
  | 'finance:dunning.settings.saveFailed'

async function readJson<T>(url: string, init: RequestInit | undefined, failureKey: FailureKey): Promise<T> {
  const response = await fetchWithAuth(url, init)
  if (!response.ok) await throwHttpError(response, i18n.t(failureKey))
  return (await response.json()) as T
}

const json = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

export function useDunningSettings(enabled: boolean) {
  return useQuery<DunningSettings>({
    queryKey: dunningKeys.settings(),
    enabled,
    queryFn: ({ signal }) => readJson(`${BASE}/settings`, { signal }, 'finance:dunning.settings.loadFailed'),
  })
}

export function useSaveDunningSettings() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...dunningKeys.all, 'settings', 'save'],
    mutationFn: (input: DunningSettingsInput) =>
      readJson<DunningSettings>(`${BASE}/settings`, json('PUT', input), 'finance:dunning.settings.saveFailed'),
    onSuccess: (settings) => queryClient.setQueryData(dunningKeys.settings(), settings),
  })
}

export type ProposalExclusions = { invoiceIds?: readonly string[]; customerIds?: readonly string[] }

export function fetchDunningProposal(
  legalEntityId: string,
  excluded: ProposalExclusions = {},
  signal?: AbortSignal,
): Promise<DunningProposal> {
  const query = new URLSearchParams({ legalEntityId })
  if (excluded.invoiceIds?.length) query.set('excludeInvoiceIds', excluded.invoiceIds.join(','))
  if (excluded.customerIds?.length) query.set('excludeCustomerIds', excluded.customerIds.join(','))
  return readJson(`${BASE}/proposal?${query}`, { signal }, 'finance:dunning.proposal.loadFailed')
}

/** Only on demand: the page never computes a proposal by itself. */
export function useDunningProposal(legalEntityId: string, requested: boolean) {
  const digest = useScopeContextDigest()
  return useQuery<DunningProposal>({
    queryKey: dunningKeys.proposal(legalEntityId, digest),
    enabled: requested && legalEntityId !== '',
    refetchOnMount: 'always',
    queryFn: ({ signal }) => fetchDunningProposal(legalEntityId, {}, signal),
  })
}

export function useApproveDunning() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...dunningKeys.all, 'approve'],
    mutationFn: (input: { key: string; body: Schemas['ApproveDunningDto'] }) =>
      readJson<DunningApproval>(
        `${BASE}/approve`,
        json('POST', input.body, { 'Idempotency-Key': input.key }),
        'finance:dunning.approve.failed',
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: dunningKeys.all }),
  })
}

/** Without a subject: the latest notices of the tenant. */
export function useDunningNotices(subject: DunningSubject | undefined, enabled: boolean) {
  const digest = useScopeContextDigest()
  return useQuery<DunningNotice[]>({
    queryKey: dunningKeys.notices(subject, digest),
    enabled,
    queryFn: ({ signal }) => {
      const query = subject ? `${subject.kind}Id=${encodeURIComponent(subject.id)}` : 'recent=true'
      return readJson(`${BASE}/notices?${query}`, { signal }, 'finance:dunning.notices.loadFailed')
    },
  })
}

/** Level and block of the open items and the due card follow every change of a notice. */
function useDunningRefresh() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: dunningKeys.all }),
      queryClient.invalidateQueries({ queryKey: receivablesKeys.all }),
    ])
}

export function useSendDunningNotice() {
  const refresh = useDunningRefresh()
  return useMutation({
    mutationKey: [...dunningKeys.all, 'send'],
    mutationFn: ({ id, channel }: { id: string; channel: DunningChannel }) =>
      readJson<DunningNotice>(`${BASE}/notices/${id}/send`, json('POST', { channel }), 'finance:dunning.notices.sendFailed'),
    onSettled: refresh,
  })
}

export type CancelDunningInput = { id: string; reason: string }

export function cancelDunningNotice({ id, ...body }: CancelDunningInput): Promise<DunningNotice> {
  return readJson(`${BASE}/notices/${id}/cancel`, json('POST', body), 'finance:dunning.notices.cancelFailed')
}

export function useCancelDunningNotice() {
  const refresh = useDunningRefresh()
  return useMutation({
    mutationKey: [...dunningKeys.all, 'cancel'],
    mutationFn: cancelDunningNotice,
    onSettled: refresh,
  })
}

/** Undo of an approval: the server cancels all of its notices, or none once one was sent. */
export function useUndoDunningApproval() {
  const refresh = useDunningRefresh()
  return useMutation({
    mutationKey: [...dunningKeys.all, 'undo-approval'],
    mutationFn: ({ approvalId, reason }: { approvalId: string; reason: string }) =>
      readJson<DunningNotice[]>(
        `${BASE}/approvals/${approvalId}/undo`,
        json('POST', { reason }),
        'finance:dunning.approve.undoFailed',
      ),
    onSettled: refresh,
  })
}

export type DunningPdfResult = { status: 'ready'; blob: Blob } | { status: 'pending' }

/** The archived letter; the first time it is created, which needs the approval right. */
export async function fetchDunningPdf(noticeId: string, canGenerate: boolean): Promise<DunningPdfResult> {
  const url = `${BASE}/notices/${noticeId}/pdf`
  const failure = () => i18n.t('finance:dunning.notices.pdfFailed')
  let response = await fetchWithAuth(url)
  if (response.status === 404 && canGenerate) {
    const generated = await fetchWithAuth(url, { method: 'POST' })
    if (!generated.ok) await throwHttpError(generated, failure())
    const { status } = (await generated.json()) as Schemas['DunningNoticePdfDto']
    if (status === 'PENDING') return { status: 'pending' }
    response = await fetchWithAuth(url)
  }
  if (!response.ok) await throwHttpError(response, failure())
  return { status: 'ready', blob: await response.blob() }
}

const blockUrl = (subject: DunningSubject) => `${BLOCKS}/${subject.kind}s/${subject.id}/block`

export function useDunningBlock(subject: DunningSubject, enabled: boolean) {
  const digest = useScopeContextDigest()
  return useQuery<DunningBlock>({
    queryKey: dunningKeys.block(subject, digest),
    enabled,
    queryFn: ({ signal }) => readJson(blockUrl(subject), { signal }, 'finance:dunning.block.loadFailed'),
  })
}

/** `null` removes the block. */
export function useSaveDunningBlock(subject: DunningSubject) {
  const refresh = useDunningRefresh()
  return useMutation({
    mutationKey: [...dunningKeys.all, 'block', subject.kind, subject.id],
    mutationFn: (input: DunningBlockInput | null) =>
      readJson<DunningBlock>(
        blockUrl(subject),
        input === null ? { method: 'DELETE' } : json('PUT', input),
        'finance:dunning.block.saveFailed',
      ),
    onSettled: refresh,
  })
}
