import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { WorkOrderDetailActionButton, type WorkOrderDetailActionBinding } from './WorkOrderDetailActionButton'

/** AUT-4065: "Vorschau" beside "Rechnung ausstellen" in the issue dialog. */
export function IssuePreviewButton({ binding, disabled }: { binding: WorkOrderDetailActionBinding; disabled: boolean }) {
  const { draft } = binding
  if (!draft) return null
  return (
    <WorkOrderDetailActionButton
      binding={binding}
      actionId={ENTITY_ACTION_IDS.workOrderPreviewDraftInvoice}
      page={draft.page}
      variant='outline'
      showIcon={false}
      className='max-sm:mt-2 max-sm:min-h-11 sm:ml-2'
      loading={draft.previewPending}
      aria-busy={draft.previewPending}
      disabled={disabled}
    />
  )
}
