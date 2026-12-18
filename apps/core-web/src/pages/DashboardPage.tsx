import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { DashboardWidgetsGrid } from '@/features/dashboard-widgets/DashboardWidgetsGrid'
import { dashboardWidgetSourcesByKey } from '@/features/dashboard-widgets/sources'
import { OnboardingChecklist } from '@/features/onboarding-checklist/OnboardingChecklist'
import { DashboardKpiRow } from '@/components/dashboard/DashboardKpiRow'
import { DashboardNewOrderAction } from '@/components/dashboard/DashboardNewOrderAction'

export default function DashboardPage() {
  const { t } = useTranslation('common')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('dashboard.title')}</h1>
        </div>
        <DashboardNewOrderAction />
      </div>

      <OnboardingChecklist />

      <DashboardKpiRow />

      <DashboardWidgetsGrid sourcesByKey={dashboardWidgetSourcesByKey} />
    </div>
  )
}
