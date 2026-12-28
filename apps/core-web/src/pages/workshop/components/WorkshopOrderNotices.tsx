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

/** The notices that apply, the most serious first. */
function useOrderNotices(order: WorkshopOrder, checkInHref: string | null): DocumentNotice[] {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const findings = useOpenFindingCount(order.id)
  const checkInOpen = useCheckInOpen(order, checkInHref)
  const readiness = useWarrantyReadiness(can(access, 'warranty_claim.read') ? order.id : '')
  const vehicleNotices = selectIntakeNotices(useVehicleNotices(order.vehicle.id, 'OPEN').data?.data ?? [])
  const missingClaims = readiness.data?.data?.length ?? 0
  const notices: DocumentNotice[] = (order.openSafetyDefects ?? []).map((defect) => ({
    id: `safety-${defect.id}`,
    content: <span className="font-medium text-destructive">{t('orderPage.notice.safety', { text: defect.finding_text })}</span>,
  }))
  if (order.aborted_at && STOPPED_STATUSES.includes(order.status)) {
    notices.push({ id: 'aborted', tone: 'warning', content: t('orderPage.notice.aborted', { reason: order.abort_reason ?? '–' }) })
  }
  if (findings > 0) notices.push({ id: 'findings', tone: 'warning', content: t('orderPage.notice.findings', { count: findings }) })
  if (checkInOpen && checkInHref) {
    notices.push({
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
          <Link to={checkInHref}>{t('orderPage.notice.checkInAction')}</Link>
        </Button>
      ),
    })
  }
  if (hasOpenLoanerAtClosing(order)) {
    const key = order.loanerBooking?.status === 'RESERVED' ? 'orderHeader.loanerReservedTitle' : 'orderHeader.loanerOpenTitle'
    notices.push({ id: 'loaner', tone: 'warning', content: t(key) })
  }
  if (missingClaims > 0) notices.push({ id: 'warranty', tone: 'warning', content: t('orderPage.notice.warranty', { count: missingClaims }) })
  return [
    ...notices,
    ...vehicleNotices.map((notice) => ({
      id: notice.id,
      tone: 'warning' as const,
      content: `${formatVehicleNoticeType(notice.type)}: ${notice.title}`,
    })),
  ]
}

/** One line of notices under the facts; opened, each one in full with its steps. */
export function WorkshopOrderNotices({ order, checkInHref }: { order: WorkshopOrder; checkInHref: string | null }) {
  const notices = useOrderNotices(order, checkInHref)
  const onlyCheckIn = notices.length === 1 && notices[0].id === 'check-in'
  // Behind a more serious notice its line and its step stand with the details.
  const checkIn = notices.slice(1).find(({ id }) => id === 'check-in')
  const details = (
    <>
      {checkIn ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {checkIn.content}
          {checkIn.action}
        </div>
      ) : null}
      <SafetyDefectWarning order={order} />
      <OrderAbortNotice order={order} />
      <OrderOpenFindings order={order} />
      <OrderOpenLoanerNotice order={order} />
      <WarrantyReadinessNotice orderId={order.id} />
      <VehicleNoticeBanner vehicleId={order.vehicle.id} orderId={order.id} />
    </>
  )
  return <DocumentNotices notices={notices} details={details} detailsEmpty={onlyCheckIn} />
}
