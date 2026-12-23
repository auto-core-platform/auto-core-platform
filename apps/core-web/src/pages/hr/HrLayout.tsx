import { NavLink, Outlet } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { cn } from '@/lib/utils'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { LeavePendingNavBadge } from '@/components/navigation/LeavePendingNavBadge'
import { PageLoader } from '@/components/ui/PageLoader'

const hrTabKeys = [
  { labelKey: 'layout.tabs.employees', to: 'employees' },
  { labelKey: 'layout.tabs.clock', to: 'clock' },
  { labelKey: 'layout.tabs.leave', to: 'leave' },
] as const

export default function HrLayout() {
  const { t } = useTranslation('hr')
  const { status, retry } = useLazyNamespaceBundleReady(['hr'])
  const access = useAccess()
  // No tab that only leads to "no access" (ACCOUNTING has no employee list, AUT-3018).
  const tabs = hrTabKeys.filter((tab) => tab.to !== 'employees' || can(access, 'employee.read'))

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
