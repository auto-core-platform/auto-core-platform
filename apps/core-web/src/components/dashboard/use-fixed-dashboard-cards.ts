import { useContext } from 'react'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { useHiddenDashboardCards, type DashboardFixedCard } from '@/api/dashboard-cards'
import { useMySites } from '@/api/sites'
import { useTyrePrepareEnabled } from '@/api/tyre-prepare'
import { DashboardWidgetsScopeContext } from '@/features/dashboard-widgets/dashboard-widgets-scope'
import { hasInspectionDueList } from '@/lib/i18n/inspection-wording'
import { canReadReceivables } from '@/lib/receivables-access'
import { isAgentSupervisionEnabled } from '@/lib/runtime-flags'

/** The fixed cards this member may see at all, in display order. */
function useAvailableCards(): DashboardFixedCard[] {
  const access = useAccess()
  const { data: session } = useAuthSession()
  const tyrePrepare = useTyrePrepareEnabled()
  const readsWorkshopKpi = can(access, 'report.workshop_kpi.read')
  // The site comparison only exists from two sites on.
  const siteCount = useMySites(readsWorkshopKpi).data?.length ?? 0
  const cards: [DashboardFixedCard, boolean][] = [
    ['bookingRequests', session?.onlineBookingEnabled === true && can(access, 'online_booking.request.read')],
    ['loanerOverdue', can(access, 'loaner.booking.read') && session?.activeSiteId !== null],
    ['revenue', can(access, 'report.revenue.read')],
    ['receivables', canReadReceivables(access)],
    ['workshopSites', readsWorkshopKpi && siteCount >= 2],
    ['pickerl', can(access, 'vehicle.pickerl.read') && hasInspectionDueList(selectEffectiveCapabilities(session))],
    ['gewaehrleistung', can(access, 'vehicle_stock.gewaehrleistung.read')],
    ['agedStock', can(access, 'vehicle_stock.report.read')],
    ['agentSupervision', isAgentSupervisionEnabled() && can(access, 'agent.supervision.read') && session?.activeSiteId !== null],
    ['leaveRequests', can(access, 'hr.leave.decide')],
    ['tyrePrepare', tyrePrepare],
    ['workshopKpi', readsWorkshopKpi],
  ]
  return cards.filter(([, available]) => available).map(([card]) => card)
}

/** Whether the "Karten" menu has anything to offer: a tenant to store the choice and at least one card (Cmd+K). */
export function useCanToggleDashboardCards(): boolean {
  const available = useAvailableCards()
  const tenantId = useContext(DashboardWidgetsScopeContext)?.tenantId
  return Boolean(tenantId) && available.length > 0
}

/** Fixed cards: which are available, which of them are shown, and how to change that. */
export function useFixedDashboardCards() {
  const available = useAvailableCards()
  const { hidden, ready, canHide, setHidden } = useHiddenDashboardCards()
  const shown = new Set(ready ? available.filter((card) => !hidden.has(card)) : [])
  return { available, shown, ready, canHide, hidden, setHidden }
}
