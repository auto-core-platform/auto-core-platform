import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

/** Cancel and submit of a task dialog, with the visible reason while submit is disabled. */
export function TaskFormFooter({
  idPrefix,
  submitLabel,
  reason,
  pending,
  actionId,
  onCancel,
}: {
  idPrefix: string
  submitLabel: string
  reason: string | null
  pending: boolean
  actionId: string
  onCancel: () => void
}) {
  const { t } = useTranslation('tasks')
  const reasonId = `${idPrefix}-reason`
  return (
    <>
      <DialogFooter>
        <Button type="button" variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={onCancel}>
          {t('buttons.cancel')}
        </Button>
        <Button
          type="submit"
          className="max-sm:min-h-11"
          data-action-id={actionId}
          disabled={pending || reason !== null}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        >
          {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {submitLabel}
        </Button>
      </DialogFooter>
      <DisabledReason id={reasonId} reason={reason} className="text-right" />
    </>
  )
}
