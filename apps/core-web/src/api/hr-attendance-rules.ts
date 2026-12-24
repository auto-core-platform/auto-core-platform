import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { hrKeys, parseHrResponse, RUNNING_REFETCH_MS, type HrApiError } from './hr'

export type AttendanceRuleProfile = components['schemas']['AttendanceRuleProfileDto']
export type AttendanceRules = components['schemas']['AttendanceRulesResponseDto']
export type UpdateAttendanceRules = components['schemas']['UpdateAttendanceRulesDto']
export type AttendanceEmployeeHints = components['schemas']['AttendanceEmployeeHintsDto']
export type AttendanceHint = components['schemas']['AttendanceHintDto']

const RULES_URL = '/api/hr/attendance/rules'

export type AttendanceHintsParams = { from: string; to: string; employeeId?: string; own?: boolean }

function hintsUrl({ from, to, employeeId, own }: AttendanceHintsParams): string {
  const query = new URLSearchParams({ from, to })
  if (employeeId) query.set('employeeId', employeeId)
  return `/api/hr/${own ? 'me/' : ''}attendance/hints?${query.toString()}`
}

/**
 * Working time hints and week totals (AUT-3010); refetched with every punch or correction (`hrKeys.all`).
 * `running`: the shown person's shift is running, so the hints follow it like the work total does.
 * `enabled: false` without a chosen person, else the request would cover the whole tenant.
 */
export function useAttendanceHints(params: AttendanceHintsParams, { enabled = true, running = false } = {}) {
  return useQuery<AttendanceEmployeeHints[], HrApiError>({
    queryKey: hrKeys.attendanceHints(params),
    queryFn: async () => parseHrResponse<AttendanceEmployeeHints[]>(await fetchWithAuth(hintsUrl(params))),
    enabled,
    refetchInterval: running ? RUNNING_REFETCH_MS : false,
  })
}

export function useAttendanceRules() {
  return useQuery<AttendanceRules, HrApiError>({
    queryKey: hrKeys.attendanceRules(),
    queryFn: async () => parseHrResponse<AttendanceRules>(await fetchWithAuth(RULES_URL)),
  })
}

export function useUpdateAttendanceRules() {
  const queryClient = useQueryClient()
  return useMutation<AttendanceRules, HrApiError, UpdateAttendanceRules>({
    mutationKey: ['hr', 'attendance-rules', 'update'],
    mutationFn: async (data) =>
      parseHrResponse<AttendanceRules>(
        await fetchWithAuth(RULES_URL, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hrKeys.all }),
  })
}
