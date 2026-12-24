import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { CapabilityGate } from '@/components/CapabilityGate'
import { AgentSupervisionDashboardWidget } from '@/components/dashboard/AgentSupervisionDashboardWidget'
import { ReceivablesDashboardCard } from '@/components/dashboard/ReceivablesDashboardCard'
import { RevenueDashboardCard } from '@/components/dashboard/RevenueDashboardCard'
import { WorkshopSitesDashboardCard } from '@/components/dashboard/WorkshopSitesDashboardCard'
import { LeaveRequestsDashboardWidget } from '@/components/hr/LeaveRequestsDashboardWidget'
import { TyrePrepareDashboardWidget } from '@/components/tyre-storage/TyrePrepareDashboardWidget'
import { AgedStockDashboardWidget } from '@/components/vehicles/AgedStockDashboardWidget'
import { GewaehrleistungDueDashboardWidget } from '@/components/vehicles/GewaehrleistungDueDashboardWidget'
import { PickerlDueDashboardWidget } from '@/components/vehicles/PickerlDueDashboardWidget'
import { BookingRequestsDashboardWidget } from '@/components/workshop/BookingRequestsDashboardWidget'
import { WorkshopKpiDashboardWidget } from '@/components/workshop/WorkshopKpiDashboardWidget'

const DUE_WINDOWS = [30, 60, 90] as const

export function DashboardKpiRow() {
  const access = useAccess()
  const canReadPickerl = can(access, 'vehicle.pickerl.read')
  const canReadGewaehrleistung = can(access, 'vehicle_stock.gewaehrleistung.read')
  const canReadStockReport = can(access, 'vehicle_stock.report.read')
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 mb-8">
      <RevenueDashboardCard />
      <ReceivablesDashboardCard />
      <WorkshopSitesDashboardCard />
      {canReadPickerl && (
        <CapabilityGate capability="pickerl57a">
          {DUE_WINDOWS.map((windowDays) => (
            <PickerlDueDashboardWidget key={windowDays} window={windowDays} />
          ))}
        </CapabilityGate>
      )}
      {canReadGewaehrleistung &&
        DUE_WINDOWS.map((windowDays) => <GewaehrleistungDueDashboardWidget key={windowDays} window={windowDays} />)}
      {canReadStockReport && <AgedStockDashboardWidget />}
      <BookingRequestsDashboardWidget />
      <AgentSupervisionDashboardWidget />
      <LeaveRequestsDashboardWidget />
      <TyrePrepareDashboardWidget />
      <WorkshopKpiDashboardWidget />
    </div>
  )
}
