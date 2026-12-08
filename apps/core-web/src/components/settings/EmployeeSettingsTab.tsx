import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { EmployeeTable } from '@/components/hr/EmployeeTable'
import { Button } from '@/components/ui/button'
import { canCreateEmployee } from '@/features/actions/action-role-predicates'

export function EmployeeSettingsTab() {
  const { t } = useTranslation('settings')
  const [createOpen, setCreateOpen] = React.useState(false)
  const access = useAccess()
  return (
    <div className='space-y-4'>
      {canCreateEmployee(access) ? (
        <div className='flex justify-end'>
          <Button type='button' onClick={() => setCreateOpen(true)}>{t('employees.createButton')}</Button>
        </div>
      ) : null}

      <EmployeeTable
        canEditHr={can(access, 'hr.leave_balance.update')}
        createOpen={createOpen}
        onCreateOpenChange={setCreateOpen}
      />
    </div>
  )
}
