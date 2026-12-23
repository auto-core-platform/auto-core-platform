import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { useHiddenDashboardCards, type DashboardFixedCard } from '@/api/dashboard-cards'
import { useTyrePrepareEnabled } from '@/api/tyre-prepare'

/** The fixed cards this member may see at all, in display order. */
function useAvailableCards(): DashboardFixedCard[] {
  const access = useAccess()
  const { data: session } = useAuthSession()
  const tyrePrepare = useTyrePrepareEnabled()
  const cards: [DashboardFixedCard, boolean][] = [
    ['bookingRequests', session?.onlineBookingEnabled === true && can(access, 'online_booking.request.read')],
    ['pickerl', can(access, 'vehicle.pickerl.read') && selectEffectiveCapabilities(session)?.pickerl57a === true],
    ['gewaehrleistung', can(access, 'vehicle_stock.gewaehrleistung.read')],
    ['agedStock', can(access, 'vehicle_stock.report.read')],
    ['leaveRequests', can(access, 'hr.leave.decide')],
    ['tyrePrepare', tyrePrepare],
    ['workshopKpi', can(access, 'report.workshop_kpi.read')],
  ]
  return cards.filter(([, available]) => available).map(([card]) => card)
}

/** Fixed cards: which are available, which of them are shown, and how to change that. */
export function useFixedDashboardCards() {
  const available = useAvailableCards()
  const { hidden, ready, canHide, setHidden } = useHiddenDashboardCards()
  const shown = new Set(ready ? available.filter((card) => !hidden.has(card)) : [])
  return { available, shown, ready, canHide, hidden, setHidden }
}
