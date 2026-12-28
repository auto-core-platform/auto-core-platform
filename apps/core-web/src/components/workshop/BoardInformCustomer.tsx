import { useContext, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { BoardCompletedOrder } from '@/api/workshop'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createWorkOrderContactActions } from '@/features/actions/work-order-contact-actions'
import { formatBoardCompletedAt } from '@/pages/workshop/workshop-board-schedule'
import { CustomerContactContext } from './customer-contact-context'

/** "Not informed" / "Informed 14:20" on a finished card, with the button that opens the contact dialog (AUT-3756). */
export function BoardInformCustomer({ order, nowMs }: { order: BoardCompletedOrder; nowMs: number }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const openContact = useContext(CustomerContactContext)
  const action = useMemo(() => createWorkOrderContactActions(t)[0], [t])
  if (!order.customer) return null
  const stamp = order.informedAt ? formatBoardCompletedAt(order.informedAt, nowMs) : null
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
      <span
        data-testid={`board-informed-${order.id}`}
        className={stamp ? 'text-xs font-medium text-success tabular-nums' : 'text-xs font-medium text-foreground'}
      >
        {stamp
          ? t('customerContact.informedAt', { time: stamp.day ? `${stamp.day} ${stamp.time}` : stamp.time })
          : t('customerContact.notInformed')}
      </span>
      {openContact && (
        <RegistryActionButton
          action={action}
          record={{ orderId: order.id, orderStatus: order.status, handedOverAt: null }}
          runContext={{
            navigate,
            page: { inform: () => openContact({ orderId: order.id, orderNumber: order.orderNumber, mode: 'inform' }) },
          }}
          access={access}
          variant="outline"
          size="sm"
          className="min-h-11"
        />
      )}
    </div>
  )
}
