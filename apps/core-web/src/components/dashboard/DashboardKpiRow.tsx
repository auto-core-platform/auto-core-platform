import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { CapabilityGate } from '@/components/CapabilityGate'
import { TyrePrepareDashboardWidget } from '@/components/tyre-storage/TyrePrepareDashboardWidget'
import { AgedStockDashboardWidget } from '@/components/vehicles/AgedStockDashboardWidget'
import { PickerlDueDashboardWidget } from '@/components/vehicles/PickerlDueDashboardWidget'
import { BookingRequestsDashboardWidget } from '@/components/workshop/BookingRequestsDashboardWidget'
import { WorkshopKpiDashboardWidget } from '@/components/workshop/WorkshopKpiDashboardWidget'

const PICKERL_DUE_WINDOWS = [30, 60, 90] as const

export function DashboardKpiRow() {
  const access = useAccess()
  const canReadPickerl = can(access, 'vehicle.pickerl.read')
  const canReadStockReport = can(access, 'vehicle_stock.report.read')
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 mb-8">
      {canReadPickerl && (
        <CapabilityGate capability="pickerl57a">
          {PICKERL_DUE_WINDOWS.map((windowDays) => (
            <PickerlDueDashboardWidget key={windowDays} window={windowDays} />
          ))}
        </CapabilityGate>
      )}
      {canReadStockReport && <AgedStockDashboardWidget />}
      <BookingRequestsDashboardWidget />
      <TyrePrepareDashboardWidget />
      <WorkshopKpiDashboardWidget />
    </div>
  )
}
