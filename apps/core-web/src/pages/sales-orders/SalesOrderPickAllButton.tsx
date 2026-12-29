import { useMemo } from 'react'
import { useIsMutating } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import { PICK_SALES_ORDER_MUTATION_KEY } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { isStepBlocked } from '@/features/actions/blocked-steps'
import { useBlockedRecordActions } from '@/features/actions/use-current-record-actions'
import { createSalesOrderPickAction } from '@/features/actions/sales-order-row-actions'
import { useSalesOrderPickHandler } from './use-sales-order-pick-handler'

/** Sits in the header of the order lines: a further button in the page header would wrap and push the lines down (AUT-3375). */
export function SalesOrderPickAllButton({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const onPick = useSalesOrderPickHandler()
  const pending = useIsMutating({ mutationKey: PICK_SALES_ORDER_MUTATION_KEY }) > 0
  const action = useMemo(() => createSalesOrderPickAction(t), [t])
  // While another step of the order runs, the page blocks this one too.
  const blocked = isStepBlocked(useBlockedRecordActions({ entity: 'sales_order', id: order.id }), action.id)
  const runContext = useMemo(() => ({ onPick: (orderId: string) => onPick(orderId) }), [onPick])

  return (
    <RegistryActionButton
      action={action}
      loading={pending}
      disabled={blocked}
      record={order}
      runContext={runContext}
      access={access}
      variant="outline"
      className="gap-2 max-sm:min-h-11"
    />
  )
}
