import { useCallback, useId, useState, type ReactNode } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { WorkshopOrder } from '@/api/types'
import { useFinanceSettings } from '@/api/useFinance'
import { DocumentMoreMenu } from '@/components/document/DocumentMoreMenu'
import { SideCardContent, SideCardHeader, SideDetails, SidePanel } from '@/components/document/SideCardHeader'
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { StatusBadge } from '@/components/status/StatusBadge'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'
import { Card } from '@/components/ui/card'
import { OrderCarAway } from '@/components/workshop/car-away/OrderCarAway'
import { OrderHandoverState } from '@/components/workshop/OrderHandoverState'
import { isWorkshopOrderLockedStatus } from '@/features/actions/action-role-predicates'
import { usePartSupplyState } from '@/features/part-supply/part-supply-context'
import { supplyHeadline } from '@/features/part-supply/supply-headline'
import { joinLabelParts } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { VehicleIncompleteNotice } from '@/features/vehicle-incomplete/VehicleIncompleteNotice'
import { nextStepText } from '@/features/workshop/next-step-text'
import { countTaskParts } from '@/features/workshop/task-part-count'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDateShort } from '@/lib/format'
import { formatCustomerName } from '@/lib/format-customer-name'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import type { useWorkshopOrderActions } from '../hooks/useWorkshopOrderActions'
import type { useWorkshopOrderSchedule } from '../hooks/useWorkshopOrderSchedule'
import { hasOtherCostBearers } from './cost-bearer-view'
import { OrderAdvisorSidePanels, OrderCommunicationPanel, OrderEstimatePanel } from './OrderAdvisorPanels'
import { OrderInternalNotes } from './OrderInternalNotes'
import { OrderIntakeHistory } from './OrderIntakeHistory'
import { INTAKE_VALUE_LABEL_KEY } from '@/features/workshop/intake-values'
import { OrderIntakeValueField } from './OrderIntakeValueField'
import { OrderInvoices } from './OrderInvoices'
import { OrderLoanerActions } from './OrderLoanerActions'
import { getOrderBillTo, OrderBillToField, OrderingCustomerLabel, useOrderBillToEntry } from './OrderParties'
import { OrderAppointmentField } from './OrderAppointmentField'
import { OrderPayerApproval, useOrderPayerApproval } from './OrderPayerApproval'
import { OrderStockTransfers } from './OrderStockTransfers'
import { WorkshopNote } from './WorkshopNote'
import { useNotesUndoRunner } from '../hooks/useNotesUndoRunner'

/** How many parts are still open and when the last one comes; nothing once all of them are there. */
export function PartsCard({ order }: { order: WorkshopOrder }) {
  const { t, i18n } = useTranslation('workshop')
  const supply = usePartSupplyState()
  const { total, open } = countTaskParts((order.tasks ?? []).flatMap((task) => task.lineItems ?? []))
  if (open === 0) return null
  const headline = supply?.missingLineIds ? supplyHeadline(supply.missingLineIds, supply.lines) : null
  return (
    <Card data-testid="order-parts-card">
      <SideCardHeader title={t('orderPage.side.parts')} compact>
        <span className="text-sm font-medium text-warning">{t('orderPage.side.partsOpen', { open, total })}</span>
      </SideCardHeader>
      {headline ? (
        <SideCardContent compact empty={false} className={cn('text-sm', headline.warning ? 'text-destructive' : 'text-muted-foreground')}>
          {nextStepText(t, { kind: 'PARTS_MISSING', count: open }, { supply: headline, language: i18n.language })}
        </SideCardContent>
      ) : null}
    </Card>
  )
}

/** "Zahler: Kunde selbst" in one line; what differs from that stands below it. */
function PayerCard({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const [editing, setEditing] = useState(false)
  const startEditing = useCallback(() => setEditing(true), [])
  const stopEditing = useCallback(() => setEditing(false), [])
  const billTo = getOrderBillTo(order)
  const billToEntries = useOrderBillToEntry(order, startEditing)
  const approval = useOrderPayerApproval(order)
  const split = useFinanceSettings().data?.split_invoicing_enabled === true && hasOtherCostBearers(order)
  if (!billTo && (isWorkshopOrderLockedStatus(order.status) || !order.customer_id)) return null
  return (
    <Card data-testid="order-payer-card">
      <SideCardHeader title={t('orderPage.side.payer')} compact>
        {billTo ? null : <span className="min-w-0 flex-1 truncate text-sm">{t(split ? 'orderPage.side.payerSplit' : 'orderPage.side.payerSelf')}</span>}
        <DocumentMoreMenu
          entries={[...billToEntries, ...approval.entries]}
          label={t('orderPage.side.payerChange')}
          triggerClassName="-mr-2 h-8 w-auto shrink-0 px-2 text-sm font-normal text-muted-foreground pointer-coarse:h-11"
          trigger={t('orderParties.change')}
        />
      </SideCardHeader>
      <SideCardContent compact empty={false} className="space-y-3 text-sm not-has-[*:not(:empty)]:hidden">
        {billTo && order.customer ? (
          <div>
            <OrderingCustomerLabel order={order} />
            <div className="font-medium">{formatCustomerName(order.customer)}</div>
          </div>
        ) : null}
        <OrderBillToField order={order} editing={editing} onDone={stopEditing} />
        <OrderPayerApproval approval={approval} />
      </SideCardContent>
    </Card>
  )
}

type NotesProps = { order: WorkshopOrder; isLocked: boolean; orderActions: ReturnType<typeof useWorkshopOrderActions> }
type NoteKind = 'workshop' | 'internal'

const NOTE_LABEL = { workshop: 'taskList.workshopNote', internal: 'taskList.internalNotes' } as const

/** The notes that are written; "+" offers the missing ones. */
function NotesCard({ order, isLocked, orderActions }: NotesProps) {
  const { t } = useTranslation('workshop')
  const [added, setAdded] = useState<NoteKind | null>(null)
  const [open, setOpen] = useState(true)
  const contentId = useId()
  useNotesUndoRunner(orderActions.runNotesUndo)
  const written = { workshop: Boolean(order.workshop_note), internal: Boolean(order.notes) }
  const shows = (kind: NoteKind) => written[kind] || added === kind
  const missing = (['workshop', 'internal'] as const).filter((kind) => !isLocked && !shows(kind))
  const empty = !shows('workshop') && !shows('internal')
  if (isLocked && empty) return null
  return (
    <Card data-testid="order-notes-card">
      <SideCardHeader title={t('orderPage.side.notes')} compact>
        <div className="flex items-center gap-1">
          <DocumentMoreMenu
            entries={missing.map((kind) => ({
              id: `note-${kind}`,
              label: t(NOTE_LABEL[kind]),
              icon: undefined,
              disabled: false,
              danger: false,
              run: () => {
                setAdded(kind)
                setOpen(true)
              },
            }))}
            label={t('orderPage.side.addNote')}
            triggerClassName="size-8 shrink-0 pointer-coarse:size-11"
            trigger={<Plus aria-hidden="true" />}
          />
          {empty ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 shrink-0 pointer-coarse:size-11"
              aria-label={t('orderPage.side.notes')}
              aria-expanded={open}
              aria-controls={contentId}
              data-action-exempt="ui-state"
              onClick={() => setOpen((value) => !value)}
            >
              <ChevronRight className={cn('size-4 text-muted-foreground transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden="true" />
            </Button>
          )}
        </div>
      </SideCardHeader>
      <SideCardContent id={contentId} compact empty={empty || !open} className="space-y-3 text-sm">
        {shows('workshop') ? (
          <WorkshopNote order={order} isLocked={isLocked} startEditing={added === 'workshop'} onSave={(value, known) => void orderActions.saveWorkshopNote(value, known)} />
        ) : null}
        {shows('internal') ? (
          <OrderInternalNotes order={order} isLocked={isLocked} startEditing={added === 'internal'} onSave={(value, known) => void orderActions.saveNotes(value, known)} />
        ) : null}
      </SideCardContent>
    </Card>
  )
}

/** The booked loaner with its steps; the booking itself starts in the "⋯" and has its dialog here. */
export function LoanerCard({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const loaner = order.loanerBooking
  const actions = <OrderLoanerActions order={order} customerName={order.customer ? formatCustomerName(order.customer) : t('orderHeader.dealerStock')} />
  if (!loaner) return actions
  return (
    <Card data-testid="order-loaner-card">
      <SideCardHeader title={t('orderPage.side.loaner')} compact>
        <StatusBadge status={loaner.status} />
      </SideCardHeader>
      <SideCardContent compact empty={false} className="space-y-2 text-sm">
        <Link
          to={`${APP_ROUTE_PATHS.workshopLoanerVehicles}?vehicle=${loaner.loanerVehicleId}`}
          className="block rounded-sm font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="order-loaner-fact"
        >
          {joinLabelParts([loaner.displayName, loaner.vehiclePlate, t('orderHeader.facts.loanerUntil', { date: formatDateShort(loaner.plannedTo) })])}
        </Link>
        {actions}
      </SideCardContent>
    </Card>
  )
}

/** Where the car is, when that is worth a word: with the customer, several visits. */
function CarStateCard({ order }: { order: WorkshopOrder }) {
  return (
    <div className="hidden space-y-2 rounded-xl border bg-card px-4 py-3 text-sm has-[p,ul,ol]:block" data-testid="order-car-state">
      <OrderCarAway order={order} />
    </div>
  )
}

function DetailRow({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 pointer-coarse:min-h-11">
      <span className="text-muted-foreground">{label}</span>
      <div className="ml-auto min-w-0 break-words text-right font-medium" data-testid={testId}>{children}</div>
    </div>
  )
}

const MORE_VALUES = ['callbackPhone', 'approvalLimitCents', 'fuelLevel'] as const

/** What is needed now and then: appointment, call back number, limits, identity of the car and where the order came from. */
export function MoreDetails({ order, schedule }: { order: WorkshopOrder; schedule: ReturnType<typeof useWorkshopOrderSchedule> }) {
  const { t } = useTranslation('workshop')
  const editable = !isWorkshopOrderLockedStatus(order.status)
  return (
    <SideDetails title={t('orderPage.side.more')} testId="order-more-details">
        <DetailRow label={t('orderHeader.promisedTime')}>
          <OrderAppointmentField schedule={schedule} />
        </DetailRow>
        {MORE_VALUES.map((field) => (
          <DetailRow key={field} label={t(INTAKE_VALUE_LABEL_KEY[field])}>
            <OrderIntakeValueField order={order} field={field} canEdit={editable} />
          </DetailRow>
        ))}
        {order.customer?.email ? <DetailRow label={t('orderPage.side.email')}>{order.customer.email}</DetailRow> : null}
        <DetailRow label={t('orderHeader.vin')}>{order.vehicle.vin || t('orderHeader.noPlate')}</DetailRow>
        {(order.legacy_ids ?? []).map(({ source_system, external_id }) => (
          <DetailRow key={source_system} label={t('orderHeader.facts.legacyNumber')} testId="order-legacy-number">{external_id}</DetailRow>
        ))}
        <OrderIntakeHistory orderId={order.id} />
    </SideDetails>
  )
}

/** Beside the tasks, three cards of lines: what needs an answer, payer and notes, the rest. What is empty takes one line. */
export function WorkshopOrderSide({
  order,
  taskWriteBlocked,
  isLocked,
  schedule,
  orderActions,
  discount,
  billing,
}: {
  order: WorkshopOrder
  taskWriteBlocked: boolean
  isLocked: boolean
  schedule: ReturnType<typeof useWorkshopOrderSchedule>
  orderActions: NotesProps['orderActions']
  /** One discount over all lines, while the order can be changed. */
  discount: ReactNode
  /** Issued invoices with "Nachberechnen". */
  billing: ReactNode
}) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <VehicleIncompleteNotice vehicle={order.vehicle} />
      {/* What the order waits for. */}
      <CarStateCard order={order} />
      <SidePanel>
        <OrderAdvisorSidePanels order={order} />
        <OrderEstimatePanel order={order} isLocked={isLocked} />
        <PartsCard order={order} />
        <OrderStockTransfers orderId={order.id} />
        <LoanerCard order={order} />
      </SidePanel>
      {/* Who pays, and what the team has to know. */}
      <SidePanel>
        <PayerCard order={order} />
        {billing}
        <OrderHandoverState order={order} />
        <OrderInvoices order={order} />
        <NotesCard order={order} isLocked={taskWriteBlocked} orderActions={orderActions} />
      </SidePanel>
      {/* Needed now and then. */}
      <SidePanel>
        <RecordTasksCard type="workshop_order" id={order.id} compact />
        <DownPaymentsCard
          source={{ workshopOrderId: order.id }}
          canRequest={order.status !== 'INVOICED' && order.status !== 'CANCELLED'}
          compact
        />
        {discount}
        <OrderCommunicationPanel order={order} />
        <MoreDetails order={order} schedule={schedule} />
        <Link
          to={`/workshop/orders/${order.id}/garantie-kulanz`}
          className="flex min-h-11 items-center justify-between rounded-xl border bg-card px-4 text-sm font-semibold hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {t('orderPage.warranty')}
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </Link>
      </SidePanel>
    </>
  )
}
