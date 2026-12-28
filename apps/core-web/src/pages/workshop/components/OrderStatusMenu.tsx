import type { ReactNode } from 'react'
import type { TFunction } from 'i18next'
import type { Access } from '@/access/access'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { focusCheckout } from '@/components/workshop/EstimateNextSteps'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useIntakeUndoStatus } from '@/api/workshop-intake-undo'
import { isIntakeUndoOffered } from '@/features/workshop/intake-undo'
import {
  canCheckInWorkshopOrder,
  canManageWorkshopTasks,
  canOpenBackOfficeDetail,
  canUpdateWorkshopOrder,
} from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createWorkOrderDetailActions } from '@/features/actions/work-order-detail-actions'
import {
  cancelBlock,
  hasStatusMenu,
  isAbortOffered,
  type OrderMenuBlock,
} from '@/features/workshop/order-status-menu'

const ITEM_CLASS = 'min-h-11 flex-col items-start gap-0.5'

function ReasonItem({ actionId, label, block, onSelect }: { actionId: string; label: string; block: OrderMenuBlock | 'SIGNED' | null; onSelect: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <DropdownMenuItem
      className={ITEM_CLASS}
      disabled={block !== null}
      data-action-id={actionId}
      data-testid={`order-status-item-${actionId}`}
      onSelect={onSelect}
    >
      <span>{label}</span>
      {block ? (
        <span className="text-xs text-muted-foreground" data-testid="order-status-item-reason">
          {t(`statusMenu.reason.${block}`)}
        </span>
      ) : null}
    </DropdownMenuItem>
  )
}

type MenuContext = {
  order: WorkshopOrder
  access: Access
  checkInHref: string | null
  onRequestCancel: () => void
  onRequestAbort: () => void
  onRequestIntakeUndo: () => void
  intakeUndoBlock: 'WORK_STARTED' | 'SIGNED' | null
}

function LinkItem({ to, label, testId }: { to: string; label: string; testId: string }) {
  return (
    <DropdownMenuItem asChild className={ITEM_CLASS}>
      <Link to={to} data-testid={testId}>{label}</Link>
    </DropdownMenuItem>
  )
}

function linkItems({ order, access, checkInHref }: MenuContext, t: TFunction<'workshop'>): ReactNode[] {
  const items: ReactNode[] = []
  if (checkInHref && canCheckInWorkshopOrder(access)) {
    items.push(<LinkItem key="check-in" to={checkInHref} label={t('orderHeader.startCheckIn')} testId="order-status-item-check-in" />)
  }
  if (order.invoice?.id && order.status === 'INVOICED' && canOpenBackOfficeDetail(access)) {
    items.push(<LinkItem key="invoice" to={`/sales/invoices/${order.invoice.id}`} label={t('checkout.openInvoice')} testId="order-status-item-invoice" />)
  }
  return items
}

function isBillingOffered(order: WorkshopOrder, access: Access, t: TFunction<'workshop'>): boolean {
  const action = createWorkOrderDetailActions(t).find((definition) => definition.id === ENTITY_ACTION_IDS.workOrderCheckout)
  const record = { id: order.id, status: order.status, invoice: order.invoice, tasks: order.tasks, purpose: order.purpose }
  return Boolean(action?.isAllowed(access) && action.isEnabled(record))
}

function actionItems({ order, access, onRequestCancel, onRequestAbort, onRequestIntakeUndo, intakeUndoBlock }: MenuContext, t: TFunction<'workshop'>): ReactNode[] {
  const input = { status: order.status, purpose: order.purpose, tasks: order.tasks }
  const items: ReactNode[] = []
  if (canManageWorkshopTasks(access) && isIntakeUndoOffered(order)) {
    items.push(
      <ReasonItem key="intake-undo" actionId={ENTITY_ACTION_IDS.workOrderIntakeUndo} label={t('intakeUndo.action')} block={intakeUndoBlock} onSelect={onRequestIntakeUndo} />,
    )
  }
  // Billing follows the registry action of the same id, so footer, Cmd+K and badge always agree.
  if (isBillingOffered(order, access, t)) {
    items.push(
      <ReasonItem key="billing" actionId={ENTITY_ACTION_IDS.workOrderCheckout} label={t('statusMenu.billing')} block={null} onSelect={focusCheckout} />,
    )
  }
  if (canManageWorkshopTasks(access) && isAbortOffered(input)) {
    items.push(
      <ReasonItem key="abort" actionId={ENTITY_ACTION_IDS.workOrderAbort} label={t('statusMenu.abort.action')} block={null} onSelect={onRequestAbort} />,
    )
  }
  if (order.status !== 'INVOICED' && canManageWorkshopTasks(access)) {
    items.push(
      <ReasonItem key="cancel" actionId={ENTITY_ACTION_IDS.workOrderCancel} label={t('statusMenu.cancel')} block={cancelBlock(input)} onSelect={onRequestCancel} />,
    )
  }
  return items
}

type MenuRequests = Pick<MenuContext, 'onRequestCancel' | 'onRequestAbort' | 'onRequestIntakeUndo'>

/** Why the way back is locked; started work is known from the order, a signature only from the server. */
function useIntakeUndoBlock(order: WorkshopOrder, access: Access): MenuContext['intakeUndoBlock'] {
  const status = useIntakeUndoStatus(order.id, isIntakeUndoOffered(order) && canUpdateWorkshopOrder(access))
  return order.status === 'IN_PROGRESS' ? 'WORK_STARTED' : (status.data?.block ?? null)
}

function useMenuItems(order: WorkshopOrder, checkInHref: string | null, requests: MenuRequests): ReactNode[] {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const intakeUndoBlock = useIntakeUndoBlock(order, access)
  // Read-only roles (no order update) get a plain badge, whatever else they may open.
  if (!canUpdateWorkshopOrder(access)) return []
  const context = { order, access, checkInHref, intakeUndoBlock, ...requests }
  return [...linkItems(context, t), ...actionItems(context, t)]
}

/**
 * The status badge of the order header (AUT-2499). The status is derived, so the badge opens a menu that dispatches to
 * the existing actions (check-in, billing, cancel) and says why one is blocked. Without any action for the member, or
 * for a cancelled order, it stays a plain badge.
 */
export function OrderStatusMenu({ order, checkInHref, ...requests }: { order: WorkshopOrder; checkInHref: string | null } & MenuRequests) {
  const { t } = useTranslation('workshop')
  const items = useMenuItems(order, checkInHref, requests)
  const badge = <StatusBadge className="shrink-0" status={order.status} />
  if (!hasStatusMenu(order.status) || items.length === 0) return badge
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex min-h-11 min-w-11 shrink-0 items-center gap-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={t('statusMenu.trigger')}
        data-testid="order-status-trigger"
      >
        {badge}
        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 max-w-[calc(100vw-2rem)]" data-testid="order-status-menu">
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
