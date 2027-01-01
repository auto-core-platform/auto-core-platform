import { formatVehicleLabel, joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import type { TFunction } from 'i18next'

import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { WorkshopOrderListRow } from '@/features/actions/work-order-row-actions'
import { getWorkshopCustomerDisplayName } from '@/features/workshop/pick-utils'
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format'
import { calculateTaskRawTotals } from '@/pages/workshop/hooks/useWorkshopCalculations'
import { isPhoneInformed, isReadyEmailProblem, noticeText } from '@/components/workshop/ready-email-actions'
import { EstimateStateBadge } from '@/components/workshop/EstimateStateBadge'
import type { ReactNode } from 'react'

/** Peek sheet subtitle: customer and vehicle, without a separator for an unknown vehicle label. */
export function workshopOrderPeekDescription(row: Pick<WorkshopOrderListRow, 'customer' | 'vehicle'>): string {
  return joinLabelParts([row.customer, row.vehicle])
}

export function workshopOrderToListRow(order: WorkshopOrder): WorkshopOrderListRow {
  return {
    id: order.id,
    orderNo: order.order_number ?? order.id,
    customer: getWorkshopCustomerDisplayName(order),
    vehicle: formatVehicleLabel(order.vehicle),
    openedAt: formatDate(order.createdAt),
    status: order.status,
    mechanicId: order.mechanicId ?? order.mechanic_id ?? null,
    bayId: order.bayId ?? order.bay_id ?? null,
    scheduledStartAt: order.scheduledStartAt ?? order.scheduled_start_at ?? null,
    scheduledEndAt: order.scheduledEndAt ?? order.scheduled_end_at ?? null,
    tasks: order.tasks,
  }
}

/** Net sum of all task lines of the order. */
export function workshopOrderPeekTotal(order: WorkshopOrder): number {
  return (order.tasks ?? []).reduce((sum, task) => {
    const totals = calculateTaskRawTotals(task)
    return sum + totals.parts + totals.fees + totals.labor
  }, 0)
}

function formatOptionalDateTime(value: string | null | undefined): string {
  return value ? formatDateTime(value) : '–'
}

/** Phone of the customer, else the callback number of the order; digits and `+` only for `tel:`. */
export function workshopOrderPeekPhone(order: WorkshopOrder): { label: string; href: string } | null {
  const label = (order.customer?.phone ?? order.callback_phone ?? '').trim()
  if (!label) return null
  return { label, href: `tel:${label.replace(/[^\d+]/g, '')}` }
}

function taskStatusLabel(t: TFunction<'workshop'>, status: WorkshopTask['status']): string {
  const labels: Record<WorkshopTask['status'], string> = {
    NOT_STARTED: t('orderCard.taskStatus.NOT_STARTED'),
    IN_PROGRESS: t('orderCard.taskStatus.IN_PROGRESS'),
    WAITING_PARTS: t('orderCard.taskStatus.WAITING_PARTS'),
    WAITING_CUSTOMER: t('orderCard.taskStatus.WAITING_CUSTOMER'),
    PAUSED: t('orderCard.taskStatus.PAUSED'),
    DONE: t('orderCard.taskStatus.DONE'),
  }
  return labels[status]
}

function PeekField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  )
}

function PeekPhone({ order }: { order: WorkshopOrder }) {
  const phone = workshopOrderPeekPhone(order)
  if (!phone) return null
  return (
    <span className="flex items-center gap-1">
      <a
        href={phone.href}
        data-testid="peek-order-phone"
        className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline"
      >
        {phone.label}
      </a>
      <CustomerOtherPhones phones={order.customer?.further_phones} shown={[phone.label]} callable />
    </span>
  )
}

export function WorkshopOrderPeekContent({
  order,
  listRow,
  t,
}: {
  order: WorkshopOrder
  listRow: WorkshopOrderListRow
  t: TFunction<'workshop'>
}) {
  const notice = order.ready_email_notice
  const tasks = order.tasks ?? []
  return (
    <div className="grid gap-4 text-sm">
      <dl className="grid gap-4 sm:grid-cols-2">
        <PeekField label={t('orders.peek.plate')}>{order.vehicle?.plate || '–'}</PeekField>
        <PeekField label={t('orders.list.columns.status')}>
          <StatusBadge status={listRow.status} />
        </PeekField>
        <PeekField label={t('orders.list.columns.customer')}>
          <span className="block">{listRow.customer}</span>
          <PeekPhone order={order} />
        </PeekField>
        <PeekField label={t('orders.peek.mechanic')}>{order.mechanic_name || '–'}</PeekField>
        <PeekField label={t('orders.peek.appointment')}>
          {formatOptionalDateTime(listRow.scheduledStartAt)}
        </PeekField>
        <PeekField label={t('orders.peek.pickup')}>{formatOptionalDateTime(order.pickup_promised_at)}</PeekField>
        <PeekField label={t('orders.peek.estimate')}>
          {order.estimateState ? <EstimateStateBadge state={order.estimateState} orderId={order.id} /> : '–'}
        </PeekField>
        <PeekField label={t('orders.peek.total')}>
          {formatCurrency(workshopOrderPeekTotal(order))}
        </PeekField>
        {notice && !isPhoneInformed(notice) && isReadyEmailProblem(notice.code) ? (
          <PeekField label={t('orders.peek.readyNotice')}>{noticeText(t, notice.code)}</PeekField>
        ) : null}
      </dl>
      <section aria-labelledby="peek-order-tasks">
        <h3 id="peek-order-tasks" className="text-muted-foreground">
          {t('orders.peek.tasks')}
        </h3>
        {tasks.length === 0 ? (
          <p data-testid="peek-order-tasks-empty">{t('orders.peek.tasksEmpty')}</p>
        ) : (
          <ul className="mt-1 grid gap-2" data-testid="peek-order-tasks">
            {tasks.map((task) => (
              <li key={task.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-words font-medium">{task.title}</span>
                <span className="shrink-0 text-muted-foreground">
                  {taskStatusLabel(t, task.status)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
