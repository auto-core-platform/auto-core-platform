import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { applyFollowUpToCachedLists } from './gewaehrleistung-follow-up-cache'
import { vehicleGewaehrleistungKeys } from './vehicle-stock'

export type FollowUpEntry = components['schemas']['FollowUpEntryResponseDto']
export type FollowUpOutcome = FollowUpEntry['outcome']
export type FollowUpSubjectType = components['schemas']['RecordFollowUpDto']['subject_type']
export type RecordFollowUpInput = components['schemas']['RecordFollowUpDto']

/** Order of the outcome select; the stand of a case follows from the outcome (the API decides). */
export const FOLLOW_UP_OUTCOMES: readonly FollowUpOutcome[] = ['REACHED', 'NO_ANSWER', 'APPOINTMENT_BOOKED', 'DECLINED']

export const followUpKeys = {
  all: ['follow-up'] as const,
  history: (subjectType: FollowUpSubjectType, subjectId: string) =>
    [...followUpKeys.all, 'history', subjectType, subjectId] as const,
}

export function useFollowUpHistory(subjectType: FollowUpSubjectType, subjectId: string, enabled: boolean) {
  return useQuery({
    queryKey: followUpKeys.history(subjectType, subjectId),
    enabled,
    queryFn: async () => {
      const params = new URLSearchParams({ subject_type: subjectType, subject_id: subjectId })
      const response = await fetchWithAuth(`/api/follow-ups?${params.toString()}`)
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
      const response = await fetchWithAuth('/api/follow-ups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.followUp.recordFailed'))
      return (await response.json()) as FollowUpEntry
    },
    onSuccess: (entry, variables) => {
      if (variables.subject_type === 'GEWAEHRLEISTUNG_SALE') {
        applyFollowUpToCachedLists(queryClient, variables.subject_id, entry)
      }
      void queryClient.invalidateQueries({ queryKey: followUpKeys.history(variables.subject_type, variables.subject_id) })
      void queryClient.invalidateQueries({ queryKey: vehicleGewaehrleistungKeys.all })
    },
  })
}
