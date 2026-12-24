import { NavLink, Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'
import { useAccess } from '@/access/use-access'
import { getVisibleHrTabs } from '@/lib/hr-tabs'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { LeavePendingNavBadge } from '@/components/navigation/LeavePendingNavBadge'
import { PageLoader } from '@/components/ui/PageLoader'

export default function HrLayout() {
  const { t } = useTranslation('hr')
  const { status, retry } = useLazyNamespaceBundleReady(['hr'])
  const tabs = getVisibleHrTabs(useAccess())

  if (status === 'loading') {
    return <PageLoader />
  }
  if (status === 'failed') {
    return <LocaleBundleLoadFailed onRetry={retry} />
  }

  return (
    <div className='space-y-6'>
      <PageHeader className='mb-0' title={t('layout.title')} />

      <nav aria-label={t('layout.sectionsAria')} className='flex gap-1 border-b border-border'>
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end
            className={({ isActive }) =>
              cn(
                'inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors pointer-coarse:min-h-11',
                isActive
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground',
              )
            }
          >
            {t(tab.labelKey)}
            {tab.to === 'leave' ? <LeavePendingNavBadge /> : null}
          </NavLink>
        ))}
      </nav>

      <Outlet />
    </div>
  )
}
