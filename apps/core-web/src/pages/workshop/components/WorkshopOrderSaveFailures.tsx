import { useTranslation } from 'react-i18next'

import type { WorkshopOrder } from '@/api/types'
import { FieldSaveFailures } from '@/features/interaction/use-optimistic-field-save'
import { useBeforeUnloadGuard } from '@/hooks/useBeforeUnloadGuard'
import type { useWorkshopOrderActions } from '../hooks/useWorkshopOrderActions'
import { OrderFieldConflictDialog } from './OrderFieldConflictDialog'

type Props = {
  order: WorkshopOrder
  actions: Pick<ReturnType<typeof useWorkshopOrderActions>, 'failures' | 'retry' | 'dismiss' | 'conflicts' | 'resolveConflict'>
}

/**
 * Visible marker for a rejected notes / reported-issue save, until the user retries, edits again or dismisses it,
 * and the choice between both versions when somebody else changed the field in the meantime.
 */
export function WorkshopOrderSaveFailures({ order, actions }: Props) {
  const { t } = useTranslation('workshop')
  // The refused text only lives in this tab.
  useBeforeUnloadGuard(actions.failures.length > 0)
  return (
    <>
      <FieldSaveFailures
        failures={actions.failures}
        message={(field) =>
          t('orderDetail.fieldSaveFailed', { record: order.order_number, field: t(`orderDetail.fieldLabels.${field}`) })
        }
        onRetry={actions.retry}
        onDismiss={actions.dismiss}
        retryLabel={t('orderDetail.saveAgain')}
        detail={({ value }) => (
          <p className="w-full whitespace-pre-wrap break-words text-foreground" data-testid="unsaved-text">
            {value.text}
          </p>
        )}
      />
      <OrderFieldConflictDialog conflict={actions.conflicts[0]} onResolve={actions.resolveConflict} />
    </>
  )
}
