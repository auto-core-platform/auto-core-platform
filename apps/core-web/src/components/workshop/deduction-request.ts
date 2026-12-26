import { createTaskOpenRequest } from './task-open-request'

const dialog = createTaskOpenRequest('acp:open-deduction-dialog')

/** Asks the deduction dialog of one task to open (Cmd+K "add deduction"). */
export const requestDeductionDialog = dialog.request
export const consumePendingDeductionDialog = dialog.consume
export const onDeductionDialogRequest = dialog.subscribe
