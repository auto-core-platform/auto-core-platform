import {
  getTaskLineItemEdit,
  markTaskLineItemEdit,
  useTaskLineItemError,
} from '@/lib/task-line-item-errors'

export type LineField = 'qty' | 'unitPrice' | 'actualHours'

/** Shows a rejected save at the field the user last edited, else as a line under the table. */
export function useLineItemFieldError(taskId: string) {
  const serverError = useTaskLineItemError(taskId)
  const edited = getTaskLineItemEdit(taskId)
  return {
    markEdited: (id: string, field: LineField) => markTaskLineItemEdit(taskId, { id, field }),
    markAdded: () => markTaskLineItemEdit(taskId, null),
    fieldError: (id: string, field: LineField) =>
      serverError && edited?.id === id && edited.field === field ? serverError : null,
    tableError: edited ? null : serverError,
  }
}
