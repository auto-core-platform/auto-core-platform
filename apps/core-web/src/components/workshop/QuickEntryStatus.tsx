import { useTranslation } from 'react-i18next'
import { DisabledReason } from '@/components/ui/disabled-reason'
import type { LineNumberError } from './line-number-input'
import { NEW_QTY_ERROR_ID } from './useQuickEntryQty'

export const ADD_REASON_ID = 'task-line-add-reason'

interface QuickEntryStatusProps {
  qtyError: LineNumberError | null
  addDisabledReason: string | null
  stagedLabel: string | null
}

/** Lines under the quick-entry row: quantity error, why "+ Hinzufügen" is disabled, and that a picked position is not added yet. */
export function QuickEntryStatus({ qtyError, addDisabledReason, stagedLabel }: QuickEntryStatusProps) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {qtyError && (
        <p id={NEW_QTY_ERROR_ID} role='alert' className='mt-1 text-xs text-destructive'>
          {t(`taskLineEditor.error.${qtyError}`)}
        </p>
      )}
      <DisabledReason id={ADD_REASON_ID} reason={addDisabledReason} className='mt-1' />
      {stagedLabel && (
        <>
          <p className='mt-1 truncate text-xs text-muted-foreground'>{stagedLabel}</p>
          {!addDisabledReason && (
            <p className='text-xs font-medium text-warning' data-testid='staged-not-added'>
              {t('taskLineEditor.notAddedYet')}
            </p>
          )}
        </>
      )}
    </>
  )
}
