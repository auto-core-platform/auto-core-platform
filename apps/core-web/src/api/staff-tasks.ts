import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type StaffTask = components['schemas']['StaffTaskResponseDto']
export type StaffTaskFollowUp = components['schemas']['StaffTaskFollowUpDto']
export type StaffTaskLinkType = components['schemas']['StaffTaskLinkDto']['type']
export type CreateStaffTaskInput = components['schemas']['CreateStaffTaskDto']
export type StaffTaskResultInput = components['schemas']['StaffTaskResultDto']
export type AssignStaffTaskInput = components['schemas']['AssignStaffTaskDto']
export type StaffTaskRole = NonNullable<components['schemas']['AssignStaffTaskDto']['assignee_role']>
type StaffTaskAssignees = components['schemas']['StaffTaskAssigneesResponseDto']
type MyStaffTasks = components['schemas']['MyStaffTasksResponseDto']

export type StaffTaskRecordLink = { type: StaffTaskLinkType; id: string }

export const staffTaskKeys = {
  all: ['staff-tasks'] as const,
  mine: () => [...staffTaskKeys.all, 'mine'] as const,
  record: (link: StaffTaskRecordLink) => [...staffTaskKeys.all, 'record', link.type, link.id] as const,
  assignees: () => [...staffTaskKeys.all, 'assignees'] as const,
  notices: () => [...staffTaskKeys.all, 'notices'] as const,
}

const NOTICE_REFRESH_MS = 60_000

async function request<T>(url: string, failure: () => string, body?: unknown, method = 'GET'): Promise<T> {
  const response = await fetchWithAuth(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) await throwHttpError(response, failure())
  return (await response.json()) as T
}

const loadFailed = () => i18n.t('tasks:loadFailed')
const changeFailed = () => i18n.t('tasks:toasts.failed')

export function useMyStaffTasks(enabled: boolean) {
  return useQuery({
    queryKey: staffTaskKeys.mine(),
    enabled,
    queryFn: () => request<MyStaffTasks>('/api/tasks/mine', loadFailed),
  })
}

export function useRecordStaffTasks(link: StaffTaskRecordLink, enabled: boolean) {
  return useQuery({
    queryKey: staffTaskKeys.record(link),
    enabled: enabled && link.id !== '',
    queryFn: () =>
      request<components['schemas']['StaffTaskListResponseDto']>(
        `/api/tasks?${new URLSearchParams({ [`${link.type}_id`]: link.id }).toString()}`,
        loadFailed,
      ),
  })
}

export function useStaffTaskAssignees(enabled: boolean) {
  return useQuery({
    queryKey: staffTaskKeys.assignees(),
    enabled,
    queryFn: () => request<StaffTaskAssignees>('/api/tasks/assignees', loadFailed),
  })
}

export function useStaffTaskNotices(enabled: boolean) {
  return useQuery({
    queryKey: staffTaskKeys.notices(),
    enabled,
    refetchInterval: NOTICE_REFRESH_MS,
    queryFn: () => request<components['schemas']['StaffTaskNoticeResponseDto']>('/api/tasks/notices', loadFailed),
  })
}

/** Every task write refreshes all task lists; a failed one too, so a task someone else took shows as taken. */
function useRefreshStaffTasks() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: staffTaskKeys.all })
}

export function useCreateStaffTask() {
  const onSettled = useRefreshStaffTasks()
  return useMutation({
    mutationKey: [...staffTaskKeys.all, 'create'],
    mutationFn: (body: CreateStaffTaskInput) =>
      request<StaffTask>('/api/tasks', () => i18n.t('tasks:toasts.createFailed'), body, 'POST'),
    onSettled,
  })
}

export function useTakeStaffTask() {
  const onSettled = useRefreshStaffTasks()
  return useMutation({
    mutationKey: [...staffTaskKeys.all, 'take'],
    mutationFn: (id: string) => request<StaffTask>(`/api/tasks/${id}/take`, changeFailed, undefined, 'POST'),
    onSettled,
  })
}

export function useStaffTaskResult() {
  const onSettled = useRefreshStaffTasks()
  return useMutation({
    mutationKey: [...staffTaskKeys.all, 'result'],
    mutationFn: ({ id, ...body }: StaffTaskResultInput & { id: string }) =>
      request<StaffTask>(`/api/tasks/${id}/result`, changeFailed, body, 'POST'),
    onSettled,
  })
}

export function useAssignStaffTask() {
  const onSettled = useRefreshStaffTasks()
  return useMutation({
    mutationKey: [...staffTaskKeys.all, 'assign'],
    mutationFn: ({ id, ...body }: AssignStaffTaskInput & { id: string }) =>
      request<StaffTask>(`/api/tasks/${id}/assign`, changeFailed, body, 'POST'),
    onSettled,
  })
}

export function useReadStaffTaskNotices() {
  const onSettled = useRefreshStaffTasks()
  return useMutation({
    mutationKey: [...staffTaskKeys.all, 'notices-read'],
    mutationFn: () => request('/api/tasks/notices/read', changeFailed, undefined, 'POST'),
    onSettled,
  })
}
