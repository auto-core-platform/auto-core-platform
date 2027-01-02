import { useCallback, useMemo, useState } from 'react'
import { ClipboardCheck, FileText, PackagePlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { useGenerateWorkshopPdf } from '@/api/workshop'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'
import type { WorkshopOrder } from '@/api/types'
import { useAuditHistoryAction } from '@/components/audit/use-audit-history-action'
import { DocumentMoreMenu, menuEntry, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import { isInvoiceOpen } from '@/components/workshop/vehicle-handover-model'
import { canCheckInWorkshopOrder, canReceiveWithoutOrder } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createWorkOrderCarAwayActions } from '@/features/actions/work-order-car-away-actions'
import { createWorkOrderHandoverActions } from '@/features/actions/work-order-handover-actions'
import { createWorkOrderLoanerBookAction, toWorkOrderLoanerRecord } from '@/features/actions/work-order-loaner-actions'
import { createWorkshopOrderJobCardPdfAction } from '@/features/actions/work-order-row-actions'
import { workshopOrderToListRow } from '@/features/peek/WorkshopOrderPeekContent'
import { useCheckInProtocol } from '@/features/workshop/check-in/use-check-in-protocol'
import { useRepairOrderMenuEntries } from '@/features/workshop/repair-order/use-repair-order-menu'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Statuses of a job that still waits for parts (the API refuses the others). */
const PARTS_OPEN_STATUSES: ReadonlyArray<WorkshopOrder['status']> = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS']

/** "Belege": the job card and, after the Annahme, its protocol for the customer. */
export function WorkshopOrderDocumentsMenu({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  const generatePdf = useGenerateWorkshopPdf()
  const [polling, setPolling] = useState(false)
  const jobCard = useMemo(() => createWorkshopOrderJobCardPdfAction(t), [t])
  const protocol = useCheckInProtocol(order)
  const entries = [
    ...menuEntry(jobCard, workshopOrderToListRow(order), { navigate, generatePdf, t, onPdfPendingChange: setPolling }, access, {
      disabled: generatePdf.isPending || polling,
    }),
    ...protocol.entries,
  ]
  return (
    <>
      <DocumentMoreMenu
        entries={entries}
        label={t('orderPage.documents')}
        triggerClassName="h-10 w-auto gap-2 border border-input bg-background px-4 max-sm:h-11 max-sm:px-3"
        trigger={
          <>
            <FileText aria-hidden="true" />
            {t('orderPage.documents')}
          </>
        }
      />
      {protocol.dialog}
    </>
  )
}

/** Entries that lead to another page of the order. */
function useLinkEntries(order: WorkshopOrder, checkInHref: string | null): MenuEntry[] {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  const { data: checkIn, isSuccess, isPending } = useWorkshopCheckIn(order.id, Boolean(checkInHref))
  const link = useCallback(
    (id: string, label: string, icon: MenuEntry['icon'], to: string): MenuEntry => ({
      id, label, icon, disabled: false, danger: false, run: () => navigate(to),
    }),
    [navigate],
  )
  const entries: MenuEntry[] = []
  // Always reachable from here, except while the main action or the notice of the page offers it.
  const isOffered = order.status === 'IN_PROGRESS' || (order.status === 'INTAKE' && !order.car_with_customer_since)
  const isShownElsewhere = isOffered && isSuccess && checkIn?.status !== 'COMPLETED'
  if (checkInHref && !isPending && !isShownElsewhere && canCheckInWorkshopOrder(access)) {
    entries.push(link(ENTITY_ACTION_IDS.workOrderCheckIn, t('orderHeader.startCheckIn'), ClipboardCheck, checkInHref))
  }
  // AUT-4595: a part fetched with only a delivery note, received and reserved for this job.
  if (canReceiveWithoutOrder(access) && PARTS_OPEN_STATUSES.includes(order.status)) {
    entries.push(
      link(
        ENTITY_ACTION_IDS.purchaseOrderReceiveWithoutOrder,
        t('orderHeader.receiveWithoutOrder'),
        PackagePlus,
        `${APP_ROUTE_PATHS.purchaseOrderWithoutOrder}?workshopOrderId=${order.id}`,
      ),
    )
  }
  return entries
}

/** "⋯" of the work order: every step that is neither the main action, a status nor a document. */
export function WorkshopOrderMoreMenu({ order, checkInHref }: { order: WorkshopOrder; checkInHref: string | null }) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const access = useAccess()
  const audit = useAuditHistoryAction('workshop_order', order.id)
  const links = useLinkEntries(order, checkInHref)
  const repairOrder = useRepairOrderMenuEntries(order)
  // Without the page's own handlers these open their dialog through `?action=`, which the mounted component picks up.
  const context = { navigate }
  const handover = { orderId: order.id, orderStatus: order.status, handedOverAt: order.vehicle_handed_over_at }
  const car = { orderId: order.id, orderStatus: order.status, carWithCustomerSince: order.car_with_customer_since }
  const invoiceNote = isInvoiceOpen(order.invoice) && !order.vehicle_handed_over_at ? t('handover.invoiceOpen') : null
  return (
    <DocumentMoreMenu
      entries={[
        ...createWorkOrderHandoverActions(t)
          .flatMap((action) => menuEntry(action, handover, context, access))
          .map((entry) => ({ ...entry, note: invoiceNote })),
        ...createWorkOrderCarAwayActions(t).flatMap((action) => menuEntry(action, car, context, access)),
        ...menuEntry(createWorkOrderLoanerBookAction(t), toWorkOrderLoanerRecord(order), context, access),
        ...links,
        ...repairOrder,
        ...menuEntry(audit.action, audit.target, audit.context, audit.access),
      ]}
    />
  )
}
