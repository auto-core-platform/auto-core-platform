import type { TFunction } from 'i18next'
import { useQuery } from '@tanstack/react-query'
import { ClipboardCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useVehicleNotices } from '@/api/vehicle-notices'
import { useWarrantyReadiness } from '@/api/warranty-brands'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'
import type { WorkshopOrder } from '@/api/types'
import { DocumentNotices, type DocumentNotice } from '@/components/document/DocumentNotices'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { WarrantyReadinessNotice } from '@/components/warranty/WarrantyReadinessNotice'
import { orderFindingsQuery } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { SafetyDefectWarning } from '@/features/workshop/safety-defect/SafetyDefectWarning'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { formatVehicleNoticeType, selectIntakeNotices } from '@/pages/vehicles/vehicle-notice-model'
import { OrderAbortNotice } from './OrderAbortNotice'
import { OrderOpenFindings } from './OrderAdvisorPanels'
import { hasOpenLoanerAtClosing, OrderOpenLoanerNotice } from './OrderOpenLoanerNotice'
import { OrderDamageReleaseButton } from './OrderDamageReleaseButton'
import { useOrderDamageRepair, type OrderDamageRepair } from './use-order-damage-repair'
import { REPAIR_ORDER_NOTICE_ID, useRepairOrderNotice } from '@/features/workshop/repair-order/use-repair-order-notice'
import { CREDIT_LIMIT_NOTICE_ID, useCreditLimitNotice } from './use-credit-limit-notice'
import { NOT_INFORMED_NOTICE_ID, useNotInformedNotice } from './use-not-informed-notice'

const STOPPED_STATUSES = ['COMPLETED', 'INVOICED', 'CANCELLED']

function useOpenFindingCount(orderId: string): number {
  const allowed = canManageWorkshopEstimates(useAccess())
  const { data } = useQuery({ ...orderFindingsQuery(orderId), enabled: allowed })
  return (data?.data ?? []).filter((finding) => finding.status === 'PENDING').length
}

/** Work has started although the Annahme was never finished: the one place that leads back to it. */
function useCheckInOpen(order: WorkshopOrder, checkInHref: string | null): boolean {
  const asked = Boolean(checkInHref) && order.status === 'IN_PROGRESS'
  const { data, isSuccess } = useWorkshopCheckIn(order.id, asked)
  return asked && isSuccess && data?.status !== 'COMPLETED'
}

type WorkshopT = TFunction<'workshop'>

function safetyNotices(t: WorkshopT, order: WorkshopOrder): DocumentNotice[] {
  return (order.openSafetyDefects ?? []).map((defect) => ({
    id: `safety-${defect.id}`,
    content: <span className="font-medium text-destructive">{t('orderPage.notice.safety', { text: defect.finding_text })}</span>,
  }))
}

function abortNotice(t: WorkshopT, order: WorkshopOrder): DocumentNotice[] {
  if (!order.aborted_at || !STOPPED_STATUSES.includes(order.status)) return []
  return [{ id: 'aborted', tone: 'warning', content: t('orderPage.notice.aborted', { reason: order.abort_reason ?? '–' }) }]
}

function countNotice(id: string, count: number, text: (count: number) => string): DocumentNotice[] {
  return count > 0 ? [{ id, tone: 'warning', content: text(count) }] : []
}

function checkInNotice(t: WorkshopT, href: string | null): DocumentNotice[] {
  if (!href) return []
  return [
    {
      id: 'check-in',
      tone: 'warning',
      content: (
        <span className="flex min-h-8 items-center gap-2 font-medium" data-testid="order-check-in-open">
          <ClipboardCheck className="size-4 shrink-0 text-warning" aria-hidden="true" />
          {t('orderPage.notice.checkIn')}
        </span>
      ),
      action: (
        <Button asChild variant="outline" size="sm" className={SIDE_ACTION}>
          <Link to={href}>{t('orderPage.notice.checkInAction')}</Link>
        </Button>
      ),
    },
  ]
}

function loanerNotice(t: WorkshopT, order: WorkshopOrder): DocumentNotice[] {
  if (!hasOpenLoanerAtClosing(order)) return []
  const reserved = order.loanerBooking?.status === 'RESERVED'
  return [{ id: 'loaner', tone: 'warning', content: t(reserved ? 'orderHeader.loanerReservedTitle' : 'orderHeader.loanerOpenTitle') }]
}

function damageRepairNotice(t: WorkshopT, repair: OrderDamageRepair | null): DocumentNotice[] {
  if (!repair) return []
  return [
    {
      id: 'damage-repair',
      tone: 'warning',
      content: <span className="flex min-h-8 items-center font-medium">{t('loaner.damage.releaseQuestion')}</span>,
      action: <OrderDamageReleaseButton repair={repair} />,
    },
  ]
}

/** The notices that apply, the most serious first. */
function useOrderNotices(order: WorkshopOrder, checkInHref: string | null, notInformed: DocumentNotice[]): DocumentNotice[] {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const findings = useOpenFindingCount(order.id)
  const checkInOpen = useCheckInOpen(order, checkInHref)
  const damageRepair = useOrderDamageRepair(order)
  const repairOrder = useRepairOrderNotice(order)
  const creditLimit = useCreditLimitNotice(order)
  const readiness = useWarrantyReadiness(can(access, 'warranty_claim.read') ? order.id : '')
  const vehicleNotices = selectIntakeNotices(useVehicleNotices(order.vehicle.id, 'OPEN').data?.data ?? [])
  return [
    ...safetyNotices(t, order),
    ...abortNotice(t, order),
    ...notInformed,
    ...creditLimit,
    ...countNotice('findings', findings, (count) => t('orderPage.notice.findings', { count })),
    ...checkInNotice(t, checkInOpen ? checkInHref : null),
    ...repairOrder,
    ...loanerNotice(t, order),
    ...damageRepairNotice(t, damageRepair),
    ...countNotice('warranty', readiness.data?.data?.length ?? 0, (count) => t('orderPage.notice.warranty', { count })),
    ...vehicleNotices.map((notice) => ({
      id: notice.id,
      tone: 'warning' as const,
      content: `${formatVehicleNoticeType(notice.type)}: ${notice.title}`,
    })),
  ]
}

/** One line of notices under the facts; opened, each one in full with its steps. */
export function WorkshopOrderNotices({ order, checkInHref }: { order: WorkshopOrder; checkInHref: string | null }) {
  const notInformed = useNotInformedNotice(order)
  const notices = useOrderNotices(order, checkInHref, notInformed.notices)
  // These two say everything in their line.
  const lineOnly = notices.length === 1 && ['check-in', REPAIR_ORDER_NOTICE_ID, NOT_INFORMED_NOTICE_ID].includes(notices[0].id)
  // Behind a more serious notice its line and its step stand with the details.
  const behind = notices.slice(1).filter(({ id }) => ['check-in', REPAIR_ORDER_NOTICE_ID, 'damage-repair', CREDIT_LIMIT_NOTICE_ID, NOT_INFORMED_NOTICE_ID].includes(id))
  const details = (
    <>
      {behind.map((notice) => (
        <div key={notice.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {notice.content}
          {notice.action}
        </div>
      ))}
      <SafetyDefectWarning order={order} />
      <OrderAbortNotice order={order} />
      <OrderOpenFindings order={order} />
      <OrderOpenLoanerNotice order={order} />
      <WarrantyReadinessNotice orderId={order.id} />
      <VehicleNoticeBanner vehicleId={order.vehicle.id} orderId={order.id} />
    </>
  )
  return (
    <>
      <DocumentNotices notices={notices} details={details} detailsEmpty={lineOnly} />
      {notInformed.dialog}
    </>
  )
}
