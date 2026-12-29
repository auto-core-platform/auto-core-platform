import type { ReactNode } from 'react'
import type { TFunction } from 'i18next'
import type { Access } from '@/access/access'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { StatusBadge } from '@/components/status/StatusBadge'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useIntakeUndoStatus } from '@/api/workshop-intake-undo'
import { isIntakeUndoOffered } from '@/features/workshop/intake-undo'
import {
  canManageWorkshopTasks,
  canOpenBackOfficeDetail,
  canUpdateWorkshopOrder,
} from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { createWorkOrderDetailActions } from '@/features/actions/work-order-detail-actions'
import {
  cancelBlock,
  hasStatusMenu,
  isAbortOffered,
  type OrderMenuBlock,
} from '@/features/workshop/order-status-menu'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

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
  openCheckout: () => void
  onRequestCancel: () => void
  onRequestAbort: () => void
  onRequestIntakeUndo: () => void
  onRequestReopenCancelled: () => void
  intakeUndoBlock: 'WORK_STARTED' | 'SIGNED' | null
}

function LinkItem({ to, label, testId }: { to: string; label: string; testId: string }) {
  return (
    <DropdownMenuItem asChild className={ITEM_CLASS}>
      <Link to={to} data-testid={testId}>{label}</Link>
    </DropdownMenuItem>
  )
}

function linkItems({ order, access }: MenuContext, t: TFunction<'workshop'>): ReactNode[] {
  const items: ReactNode[] = []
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

/** The last step of the menu: cancel an open order, or take a cancellation back (AUT-4028). */
function endItems(context: MenuContext, t: TFunction<'workshop'>): ReactNode[] {
  const { order, onRequestCancel } = context
  if (order.status === 'INVOICED') return []
  if (order.status === 'CANCELLED') {
    return [<ReasonItem key="reopen" actionId={ENTITY_ACTION_IDS.workOrderReopenCancelled} label={t('cancelUndo.action')} block={null} onSelect={context.onRequestReopenCancelled} />]
  }
  const input = { status: order.status, purpose: order.purpose, tasks: order.tasks }
  return [<ReasonItem key="cancel" actionId={ENTITY_ACTION_IDS.workOrderCancel} label={t('statusMenu.cancel')} block={cancelBlock(input)} onSelect={onRequestCancel} />]
}

function actionItems(context: MenuContext, t: TFunction<'workshop'>): ReactNode[] {
  const { order, access, openCheckout, onRequestAbort, onRequestIntakeUndo, intakeUndoBlock } = context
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
      <ReasonItem key="billing" actionId={ENTITY_ACTION_IDS.workOrderCheckout} label={t('statusMenu.billing')} block={null} onSelect={openCheckout} />,
    )
  }
  if (canManageWorkshopTasks(access) && isAbortOffered(input)) {
    items.push(
      <ReasonItem key="abort" actionId={ENTITY_ACTION_IDS.workOrderAbort} label={t('statusMenu.abort.action')} block={null} onSelect={onRequestAbort} />,
    )
  }
  if (canManageWorkshopTasks(access)) items.push(...endItems(context, t))
  return items
}

type MenuRequests = Pick<MenuContext, 'onRequestCancel' | 'onRequestAbort' | 'onRequestIntakeUndo' | 'onRequestReopenCancelled'>

/** Why the way back is locked; started work is known from the order, a signature only from the server. */
function useIntakeUndoBlock(order: WorkshopOrder, access: Access): MenuContext['intakeUndoBlock'] {
  const status = useIntakeUndoStatus(order.id, isIntakeUndoOffered(order) && canUpdateWorkshopOrder(access))
  return order.status === 'IN_PROGRESS' ? 'WORK_STARTED' : (status.data?.block ?? null)
}

function useMenuItems(order: WorkshopOrder, requests: MenuRequests): ReactNode[] {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const navigate = useNavigate()
  const intakeUndoBlock = useIntakeUndoBlock(order, access)
  // Read-only roles (no order update) get a plain badge, whatever else they may open.
  if (!canUpdateWorkshopOrder(access)) return []
  const openCheckout = () =>
    navigate(buildActionDialogHref(APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', order.id), ENTITY_ACTION_IDS.workOrderCheckout), { replace: true })
  const context = { order, access, openCheckout, intakeUndoBlock, ...requests }
  return [...linkItems(context, t), ...actionItems(context, t)]
}

/**
 * The status badge of the order header (AUT-2499). The status is derived, so the badge opens a menu that dispatches to
 * the existing actions (billing, cancel) and says why one is blocked. Without any action for the member, or
 * for a cancelled order, it stays a plain badge.
 */
export function OrderStatusMenu({ order, ...requests }: { order: WorkshopOrder } & MenuRequests) {
  const { t } = useTranslation(['workshop', 'enums'])
  const items = useMenuItems(order, requests)
  const badge = <StatusBadge className="shrink-0" status={order.status} />
  if (!hasStatusMenu(order.status, order.cancelReopenOffered) || items.length === 0) return badge
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex min-h-8 shrink-0 max-md:min-h-11 pointer-coarse:min-h-11 items-center gap-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={t('workshop:orderPage.changeStatus', { status: t(`enums:status.${order.status}`) })}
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
