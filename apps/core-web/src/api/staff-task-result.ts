import { useMutation, useQueryClient } from '@tanstack/react-query'
import { refreshInfiniteLists } from '@/lib/infinite-list-query'
import { customerKeys } from './customers'
import type { components } from './generated/openapi'
import {
  changeStaffTaskFailed,
  staffTaskKeys,
  staffTaskRequest,
  useRefreshStaffTasks,
  type StaffTask,
} from './staff-tasks'

type StaffTaskResultInput = components['schemas']['StaffTaskResultDto']

// Separate from `staff-tasks.ts`: the nav badge loads that file at startup, the customer API must stay out of it.
export function useStaffTaskResult() {
  const queryClient = useQueryClient()
  const onSettled = useRefreshStaffTasks()
  return useMutation({
    mutationKey: [...staffTaskKeys.all, 'result'],
    mutationFn: ({ id, ...body }: StaffTaskResultInput & { id: string }) =>
      staffTaskRequest<StaffTask>(`/api/tasks/${id}/result`, changeStaffTaskFailed, body, 'POST'),
    // A finished task is a new history entry; the timeline is a static list and only an explicit refresh reads it.
    onSuccess: (task) => {
      const customer = task.links.find((link) => link.type === 'customer')
      if (task.status === 'DONE' && customer) void refreshInfiniteLists(queryClient, customerKeys.activity(customer.id))
    },
    onSettled,
  })
}
