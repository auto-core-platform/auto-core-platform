import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { agentProposalKeys } from '@/api/agent-proposals'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import { workshopKeys } from '@/api/workshop/keys'
import { estimateQueryRoots } from '@/api/estimate-query-keys'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'

export type FindingPhonePreview = components['schemas']['FindingPhonePreviewResponseDto']
export type FindingPhoneLines = components['schemas']['FindingPhonePreviewDto']
export type ApproveFindingByPhoneBody = components['schemas']['ApproveFindingByPhoneDto']

type Target = { orderId: string; proposalId: string }

const url = ({ orderId, proposalId }: Target) =>
  `/api/workshop/orders/${encodeURIComponent(orderId)}/findings/${encodeURIComponent(proposalId)}/phone-approval`

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetchWithAuth(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) await throwHttpError(response, i18n.t('workshop:phoneAnswer.failed'))
  return (await response.json()) as T
}

/** Old, extra and new gross total of a yes. Read fresh on every opening: the order may have changed. */
export function useFindingPhonePreview(target: Target, lines: FindingPhoneLines) {
  return useQuery({
    // Outside the order's keys: a realtime refresh must not swap the amount the advisor is telling the customer.
    queryKey: ['workshop-phone-preview', target.orderId, target.proposalId, lines.line_items_version ?? null],
    queryFn: () => post<FindingPhonePreview>(`${url(target)}/preview`, lines),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  })
}

export function useApproveFindingByPhone(target: Target) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: ApproveFindingByPhoneBody) => post(url(target), body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(target.orderId) })
      void queryClient.invalidateQueries({ queryKey: workshopCommunicationKeys.order(target.orderId) })
      void queryClient.invalidateQueries({ queryKey: estimateQueryRoots.estimates })
      void queryClient.invalidateQueries({ queryKey: agentProposalKeys.all })
    },
  })
}
