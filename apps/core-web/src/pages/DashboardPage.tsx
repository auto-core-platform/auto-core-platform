import { lazy, Suspense, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { DashboardWidgetsGrid } from '@/features/dashboard-widgets/DashboardWidgetsGrid'
import { dashboardWidgetSourcesByKey } from '@/features/dashboard-widgets/sources'
import { OnboardingChecklist } from '@/features/onboarding-checklist/OnboardingChecklist'
import { DashboardKpiRow } from '@/components/dashboard/DashboardKpiRow'
import { DashboardNewOrderAction } from '@/components/dashboard/DashboardNewOrderAction'
import { DashboardCardsMenu } from '@/components/dashboard/DashboardCardsMenu'
import { useFixedDashboardCards } from '@/components/dashboard/use-fixed-dashboard-cards'
import { BookingRequestsDashboardWidget } from '@/components/workshop/BookingRequestsDashboardWidget'

const MyTasksCard = lazy(() => import('@/components/tasks/MyTasksCard').then((m) => ({ default: m.MyTasksCard })))

export default function DashboardPage() {
  const { t } = useTranslation('common')
  const { shown } = useFixedDashboardCards()
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  return (
    <div className="space-y-8 max-sm:space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('dashboard.title')}</h1>
        </div>
        <div className="flex items-center gap-2">
          <DashboardCardsMenu />
          <DashboardNewOrderAction />
        </div>
      </div>

      {/* Today's work comes first (AUT-2851); setup steps and the longer-term cards follow. */}
      <DashboardWidgetsGrid
        sourcesByKey={dashboardWidgetSourcesByKey}
        dayCard={shown.has('bookingRequests') ? <BookingRequestsDashboardWidget key="bookingRequests" /> : null}
      />

      <Suspense fallback={null}>
        <MyTasksCard />
      </Suspense>

      <OnboardingChecklist />

      <DashboardKpiRow />
    </div>
  )
}
