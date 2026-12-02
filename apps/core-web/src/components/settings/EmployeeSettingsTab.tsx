import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { useAuthSession } from '@/api/auth-session'
import { EmployeeTable } from '@/components/hr/EmployeeTable'
import { Button } from '@/components/ui/button'

export function EmployeeSettingsTab() {
  const { t } = useTranslation('settings')
  const sessionQuery = useAuthSession()
  const [createOpen, setCreateOpen] = React.useState(false)
  return (
    <div className='space-y-4'>
      <div className='flex justify-end'>
        <Button type='button' onClick={() => setCreateOpen(true)}>{t('employees.createButton')}</Button>
      </div>

      <EmployeeTable
        activeRole={sessionQuery.data?.activeRole}
        createOpen={createOpen}
        onCreateOpenChange={setCreateOpen}
      />
    </div>
  )
}
