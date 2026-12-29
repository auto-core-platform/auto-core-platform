import { AgentSupervisionDashboardWidget } from '@/components/dashboard/AgentSupervisionDashboardWidget'
import { LoanerOverdueDashboardCard } from '@/components/dashboard/LoanerOverdueDashboardCard'
import { ReceivablesDashboardCard } from '@/components/dashboard/ReceivablesDashboardCard'
import { RevenueDashboardCard } from '@/components/dashboard/RevenueDashboardCard'
import { useFixedDashboardCards } from '@/components/dashboard/use-fixed-dashboard-cards'
import { WorkshopSitesDashboardCard } from '@/components/dashboard/WorkshopSitesDashboardCard'
import { LeaveRequestsDashboardWidget } from '@/components/hr/LeaveRequestsDashboardWidget'
import { TyrePrepareDashboardWidget } from '@/components/tyre-storage/TyrePrepareDashboardWidget'
import { AgedStockDashboardWidget } from '@/components/vehicles/AgedStockDashboardWidget'
import { GewaehrleistungDueDashboardWidget } from '@/components/vehicles/GewaehrleistungDueDashboardWidget'
import { PickerlDueDashboardWidget } from '@/components/vehicles/PickerlDueDashboardWidget'
import { WorkshopKpiDashboardWidget } from '@/components/workshop/WorkshopKpiDashboardWidget'

/** The fixed cards below today's work. Online requests belong to today and sit with the widgets (DashboardPage). */
export function DashboardKpiRow() {
  const { shown } = useFixedDashboardCards()
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 mb-8">
      {shown.has('loanerOverdue') && <LoanerOverdueDashboardCard />}
      {shown.has('revenue') && <RevenueDashboardCard />}
      {shown.has('receivables') && <ReceivablesDashboardCard />}
      {shown.has('workshopSites') && <WorkshopSitesDashboardCard />}
      {shown.has('pickerl') && <PickerlDueDashboardWidget />}
      {shown.has('gewaehrleistung') && <GewaehrleistungDueDashboardWidget />}
      {shown.has('agedStock') && <AgedStockDashboardWidget />}
      {shown.has('agentSupervision') && <AgentSupervisionDashboardWidget />}
      {shown.has('leaveRequests') && <LeaveRequestsDashboardWidget />}
      {shown.has('tyrePrepare') && <TyrePrepareDashboardWidget />}
      {shown.has('workshopKpi') && <WorkshopKpiDashboardWidget />}
    </div>
  )
}
