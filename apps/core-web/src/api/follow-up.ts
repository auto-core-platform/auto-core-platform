import { estimateQueryRoots } from '@/api/estimate-query-keys'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { applyFollowUpToCachedLists } from './gewaehrleistung-follow-up-cache'
import { applyCallsBlockedToEstimateLists, applyFollowUpToEstimateLists } from './workshop-estimate-follow-up-cache'
import { VEHICLE_NOTICES_QUERY_ROOT } from './vehicle-notice-query-root'
import { vehicleGewaehrleistungKeys } from './vehicle-stock'
import { vehicleKeys } from './vehicles'
import { customerKeys } from './customers'

export type FollowUpEntry = components['schemas']['FollowUpEntryResponseDto']
export type FollowUpOutcome = FollowUpEntry['outcome']
export type FollowUpSubjectType = components['schemas']['RecordGewaehrleistungFollowUpDto']['subject_type']
/** `also_subject_ids`: further open notices of the same vehicle that the same call covers (AUT-3676). */
export type RecordFollowUpInput = components['schemas']['RecordGewaehrleistungFollowUpDto'] & { also_subject_ids?: string[] }
export type CallReason = components['schemas']['RecordCallReasonDto']['reason']

/** Order of the outcome select; the stand of a case follows from the outcome (the API decides). */
export const FOLLOW_UP_OUTCOMES: readonly FollowUpOutcome[] = ['REACHED', 'NO_ANSWER', 'APPOINTMENT_BOOKED', 'DECLINED']

export const followUpKeys = {
  all: estimateQueryRoots.followUps,
  history: (subjectType: FollowUpSubjectType, subjectId: string) =>
    [...followUpKeys.all, 'history', subjectType, subjectId] as const,
}

/** Estimate versions have their own, permission-checked route (AUT-1929); the other subjects use the generic one. */
function historyUrl(subjectType: FollowUpSubjectType, subjectId: string): string {
  if (subjectType === 'ESTIMATE_VERSION') return `/api/workshop/estimates/${subjectId}/follow-ups`
  if (subjectType === 'VEHICLE_NOTICE') return `/api/follow-ups/vehicle-notices/${subjectId}`
  return `/api/follow-ups?${new URLSearchParams({ subject_type: subjectType, subject_id: subjectId }).toString()}`
}

function recordRequest(body: RecordFollowUpInput): {
  url: string
  body: unknown
} {
  const { also_subject_ids = [], ...entry } = body
  const { outcome, note, follow_up_on } = entry
  if (body.subject_type === 'VEHICLE_NOTICE') {
    return {
      url: '/api/follow-ups/vehicle-notices',
      body: { notice_ids: [body.subject_id, ...also_subject_ids], outcome, note, follow_up_on },
    }
  }
  if (body.subject_type !== 'ESTIMATE_VERSION') return { url: '/api/follow-ups', body: entry }
  return {
    url: `/api/workshop/estimates/${body.subject_id}/follow-ups`,
    body: { outcome, note, follow_up_on },
  }
}

export function useFollowUpHistory(subjectType: FollowUpSubjectType, subjectId: string, enabled: boolean) {
  return useQuery({
    queryKey: followUpKeys.history(subjectType, subjectId),
    enabled,
    queryFn: async () => {
      const response = await fetchWithAuth(historyUrl(subjectType, subjectId))
      if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.followUp.loadFailed'))
      return (await response.json()) as components['schemas']['FollowUpHistoryResponseDto']
    },
  })
}

export function useRecordFollowUp() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...followUpKeys.all, 'record'],
    mutationFn: async (body: RecordFollowUpInput) => {
      const request = recordRequest(body)
      const response = await fetchWithAuth(request.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.body),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.followUp.recordFailed'))
      const saved = (await response.json()) as FollowUpEntry | components['schemas']['FollowUpHistoryResponseDto']
      return 'data' in saved ? saved.data[0] : saved
    },
    onSuccess: (entry, variables) => {
      if (variables.subject_type === 'GEWAEHRLEISTUNG_SALE') {
        applyFollowUpToCachedLists(queryClient, variables.subject_id, entry)
      }
      if (variables.subject_type === 'ESTIMATE_VERSION') {
        applyFollowUpToEstimateLists(queryClient, variables.subject_id, entry)
      }
      if (variables.subject_type === 'VEHICLE_NOTICE') {
        void queryClient.invalidateQueries({ queryKey: VEHICLE_NOTICES_QUERY_ROOT })
      }
      for (const id of [variables.subject_id, ...(variables.also_subject_ids ?? [])]) {
        void queryClient.invalidateQueries({ queryKey: followUpKeys.history(variables.subject_type, id) })
      }
      void queryClient.invalidateQueries({ queryKey: vehicleGewaehrleistungKeys.all })
      if (variables.grant_phone_consent || variables.revoke_phone_consent) {
        void queryClient.invalidateQueries({ queryKey: vehicleKeys.pickerlDueAll() })
        void queryClient.invalidateQueries({ queryKey: customerKeys.all })
      }
    },
  })
}

/** Stores why a customer without consent is called; only then the number becomes clickable (AUT-3688). */
export function useRecordCallReason() {
  return useMutation({
    mutationKey: [...followUpKeys.all, 'call-reason'],
    mutationFn: async (body: components['schemas']['RecordCallReasonDto']) => {
      const response = await fetchWithAuth('/api/follow-ups/call-reasons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.followUp.callReasonFailed'))
      return (await response.json()) as components['schemas']['CallReasonResponseDto']
    },
  })
}

type EstimateNoCallsResult = components['schemas']['EstimateNoCallsResponseDto']

/** "Kunde will keine Anrufe" (AUT-2539): blocks the phone contact of the estimate's customer at once. */
export function useBlockEstimateCalls() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...followUpKeys.all, 'no-calls'],
    mutationFn: async (versionId: string) => {
      const response = await fetchWithAuth(`/api/workshop/estimates/${versionId}/no-calls`, { method: 'POST' })
      if (!response.ok) await throwHttpError(response, i18n.t('workshop:estimateList.noCalls.error'))
      return (await response.json()) as EstimateNoCallsResult
    },
    onSuccess: (result) => applyCallsBlockedToEstimateLists(queryClient, result.customer_id),
  })
}
