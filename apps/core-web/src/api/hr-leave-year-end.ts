import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'

import { fetchWithAuth } from './client'
import { employeeKeys } from './employees'
import type { components } from './generated/openapi'
import { hrKeys, parseHrResponse, type HrApiError } from './hr'

const HR_API = '/api/hr'

export type LeaveYearEnd = components['schemas']['LeaveYearEndResponseDto']
export type LeaveYearEndEmployee = components['schemas']['LeaveYearEndEmployeeDto']
export type ApplyLeaveCarryoverPayload = components['schemas']['ApplyLeaveCarryoverDto']

const yearEndKey = (fromYear: number | null) => [...hrKeys.all, 'leave-year-end', fromYear] as const

const jsonPost = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** For endpoints answering 204: only an error has a body to read. */
async function expectOk(response: Response): Promise<void> {
  if (!response.ok) await parseHrResponse(response)
}

function invalidate(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: hrKeys.all }),
    queryClient.invalidateQueries({ queryKey: employeeKeys.all }),
  ])
}

export function useLeaveYearEnd(fromYear: number | null) {
  return useQuery<LeaveYearEnd, HrApiError>({
    queryKey: yearEndKey(fromYear),
    queryFn: async () =>
      parseHrResponse<LeaveYearEnd>(await fetchWithAuth(`${HR_API}/leave/year-end${fromYear ? `?fromYear=${fromYear}` : ''}`)),
  })
}

// Refetched after errors too: a refused strike or undo means the list is out of date.
function useRefetch() {
  const queryClient = useQueryClient()
  return () => invalidate(queryClient)
}

export function useApplyLeaveCarryover() {
  const onSettled = useRefetch()
  return useMutation<LeaveYearEnd, HrApiError, ApplyLeaveCarryoverPayload>({
    mutationKey: ['hr', 'leave-year-end', 'carryover'],
    mutationFn: async (payload) =>
      parseHrResponse<LeaveYearEnd>(await fetchWithAuth(`${HR_API}/leave/year-end/carryover`, jsonPost(payload))),
    onSettled,
  })
}

export function useSendLeaveReminder() {
  const onSettled = useRefetch()
  return useMutation<void, HrApiError, string>({
    mutationKey: ['hr', 'leave-year-end', 'remind'],
    mutationFn: async (employeeId) =>
      expectOk(await fetchWithAuth(`${HR_API}/leave/year-end/${employeeId}/reminder`, { method: 'POST' })),
    onSettled,
  })
}

export function useForfeitLeave() {
  const onSettled = useRefetch()
  return useMutation<void, HrApiError, { employeeId: string; originYear: number; minutes: number; reason: string }>({
    mutationKey: ['hr', 'leave-year-end', 'forfeit'],
    mutationFn: async ({ employeeId, ...body }) =>
      expectOk(await fetchWithAuth(`${HR_API}/leave/year-end/${employeeId}/forfeit`, jsonPost(body))),
    onSettled,
  })
}

export function useRevertLeaveForfeiture() {
  const onSettled = useRefetch()
  return useMutation<void, HrApiError, string>({
    mutationKey: ['hr', 'leave-year-end', 'forfeit-revert'],
    mutationFn: async (id) => expectOk(await fetchWithAuth(`${HR_API}/leave/forfeitures/${id}/revert`, { method: 'POST' })),
    onSettled,
  })
}
