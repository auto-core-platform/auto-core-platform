import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Employees are maintained in one place (HR); the settings tab only points there (AUT-1412). */
export function EmployeeSettingsTab() {
  const { t } = useTranslation('settings')
  const access = useAccess()
  const canOpenHr = can(access, 'employee.read')
  return (
    <div className='space-y-4' data-testid='employee-settings-link'>
      <p className='text-sm text-muted-foreground'>
        {canOpenHr ? t('employees.movedHint') : t('employees.movedHintNoAccess')}
      </p>
      {canOpenHr ? (
        <Button asChild className='min-h-11'>
          <Link to={APP_ROUTE_PATHS.hrEmployees}>{t('employees.openHr')}</Link>
        </Button>
      ) : null}
    </div>
  )
}
