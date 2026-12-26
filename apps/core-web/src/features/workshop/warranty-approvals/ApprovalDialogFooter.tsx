import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

type ApprovalDialogFooterProps = {
  reasonId: string
  /** Why saving is not possible yet; shown under the save button. */
  blocked: string | undefined
  isSubmitting: boolean
  saveLabel: string
  onClose: () => void
}

export function ApprovalDialogFooter({ reasonId, blocked, isSubmitting, saveLabel, onClose }: ApprovalDialogFooterProps) {
  const { t } = useTranslation('workshop')
  return (
    <DialogFooter className="max-sm:gap-2">
      <Button
        type="button"
        variant="outline"
        data-action-exempt="ui-state"
        onClick={onClose}
        disabled={isSubmitting}
        className="max-sm:min-h-11"
      >
        {t('warrantyClaimsPage.dialog.cancel')}
      </Button>
      <div className="flex flex-col gap-1 sm:items-end">
        <Button
          type="submit"
          disabled={isSubmitting || blocked !== undefined}
          aria-describedby={disabledReasonDescribedBy(reasonId, blocked)}
          className="max-sm:min-h-11"
        >
          {saveLabel}
        </Button>
        <DisabledReason id={reasonId} reason={blocked} />
      </div>
    </DialogFooter>
  )
}
