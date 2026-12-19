import {
  getTaskLineItemEdit,
  useTaskLineItemError,
} from '@/lib/task-line-item-errors'

/** Shows a rejected save at the field the user last edited, else as a line under the table. */
export function useLineItemFieldError(taskId: string) {
  const serverError = useTaskLineItemError(taskId)
  const edited = getTaskLineItemEdit(taskId)
  return {
    fieldError: (id: string, field: string) =>
      serverError && edited?.id === id && edited.field === field ? serverError : null,
  }
}

/** A rejected save that belongs to no single field (added or removed line). */
export function LineItemTableError({ taskId }: { taskId: string }) {
  const serverError = useTaskLineItemError(taskId)
  if (!serverError || getTaskLineItemEdit(taskId)) return null
  return (
    <p role='alert' className='text-xs text-destructive'>
      {serverError}
    </p>
  )
}
