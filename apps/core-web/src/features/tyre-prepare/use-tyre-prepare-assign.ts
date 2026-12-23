import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAssignTyreOutboundSet } from '@/api/tyre-outbound'
import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { getErrorMessage } from '@/lib/error-utils'

/** "Diesen Satz wählen" on a row to clarify: assigns that set to the row's order. */
export function useTyrePrepareAssign() {
  const { t } = useTranslation('inventory')
  const assign = useAssignTyreOutboundSet()
  return {
    pending: assign.isPending,
    assign: (item: TyrePrepareItem) =>
      assign.mutate(
        { orderId: item.workshopOrderId, tyreSetId: item.tyreSetId },
        {
          onSuccess: () => toast.success(t('tyreStorage.prepare.setAssigned')),
          onError: (error) => toast.error(getErrorMessage(error, t('tyreStorage.outbound.failed'))),
        },
      ),
  }
}
