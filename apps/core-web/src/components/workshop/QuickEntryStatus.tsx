import { useTranslation } from 'react-i18next'
import { DisabledReason } from '@/components/ui/disabled-reason'
import type { LineNumberError } from './line-number-input'
import { NEW_QTY_ERROR_ID } from './useQuickEntryQty'

export const ADD_REASON_ID = 'task-line-add-reason'

interface QuickEntryStatusProps {
  qtyError: LineNumberError | null
  addDisabledReason: string | null
}

/** Lines under the quick-entry row: quantity error and why "+ Hinzufügen" is disabled. */
export function QuickEntryStatus({ qtyError, addDisabledReason }: QuickEntryStatusProps) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {qtyError && (
        <p id={NEW_QTY_ERROR_ID} role='alert' className='mt-1 text-xs text-destructive'>
          {t(`taskLineEditor.error.${qtyError}`)}
        </p>
      )}
      <DisabledReason id={ADD_REASON_ID} reason={addDisabledReason} className='mt-1' />
    </>
  )
}
