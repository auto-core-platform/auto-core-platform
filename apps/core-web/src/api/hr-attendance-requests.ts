import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { HrApiError, hrKeys, type AttendanceEvent } from './hr'

export type AttendanceRequest = components['schemas']['HrAttendanceRequestResponseDto']
export type CreateAttendanceRequestPayload = components['schemas']['CreateHrAttendanceRequestDto']

/** All under `hrKeys.all`, so every attendance change (also from realtime) refetches them. */
const requestKeys = {
  mine: () => [...hrKeys.all, 'attendance-requests', 'mine'] as const,
  pending: () => [...hrKeys.all, 'attendance-requests', 'pending'] as const,
  myDay: (day: string) => [...hrKeys.all, 'my-attendance', day] as const,
}

async function read<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const { message, status, data } = await parseHttpError(response)
    throw new HrApiError(message, status, data)
  }
  return response.json() as Promise<T>
}

function post(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

export function useMyAttendanceEntries(day: string) {
  return useQuery<AttendanceEvent[], HrApiError>({
    queryKey: requestKeys.myDay(day),
    enabled: day !== '',
    queryFn: async () => read(await fetchWithAuth(`/api/hr/me/attendance?day=${day}`)),
  })
}

export function useMyAttendanceRequests(enabled: boolean) {
  return useQuery<AttendanceRequest[], HrApiError>({
    queryKey: requestKeys.mine(),
    enabled,
    queryFn: async () => read(await fetchWithAuth('/api/hr/me/attendance-requests')),
  })
}

export function usePendingAttendanceRequests(enabled: boolean) {
  return useQuery<AttendanceRequest[], HrApiError>({
    queryKey: requestKeys.pending(),
    enabled,
    queryFn: async () => read(await fetchWithAuth('/api/hr/attendance-requests')),
  })
}

export function useCreateAttendanceRequest() {
  const queryClient = useQueryClient()
  return useMutation<AttendanceRequest, HrApiError, CreateAttendanceRequestPayload>({
    mutationKey: ['hr', 'attendance-request', 'create'],
    mutationFn: async (payload) => read(await fetchWithAuth('/api/hr/me/attendance-requests', post(payload))),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: hrKeys.all }),
  })
}

export type AttendanceRequestDecision = { id: string; decision: 'approve' } | { id: string; decision: 'reject'; reason: string }

export function useDecideAttendanceRequest() {
  const queryClient = useQueryClient()
  return useMutation<AttendanceRequest, HrApiError, AttendanceRequestDecision>({
    mutationKey: ['hr', 'attendance-request', 'decide'],
    mutationFn: async (input) =>
      read(
        input.decision === 'reject'
          ? await fetchWithAuth(`/api/hr/attendance-requests/${input.id}/reject`, post({ reason: input.reason }))
          : await fetchWithAuth(`/api/hr/attendance-requests/${input.id}/approve`, post({})),
      ),
    // Also after a 409: a request decided elsewhere must leave the open list.
    onSettled: () => queryClient.invalidateQueries({ queryKey: hrKeys.all }),
  })
}
