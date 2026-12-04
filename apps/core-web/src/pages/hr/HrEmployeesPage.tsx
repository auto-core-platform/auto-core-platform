import * as React from 'react'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { useAuthSession } from '@/api/auth-session'
import { EmployeeTable } from '@/components/hr/EmployeeTable'
import { createHrEmployeeActions } from '@/features/actions/hr-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { ensureNamespaceLoaded } from '@/lib/i18n'

export default function HrEmployeesPage() {
  const { t } = useTranslation('hr')
  useEffect(() => {
    void ensureNamespaceLoaded('hr')
  }, [])

  const navigate = useNavigate()
  const sessionQuery = useAuthSession()
  const [createOpen, setCreateOpen] = React.useState(false)
  const openCreate = React.useCallback(() => setCreateOpen(true), [])
  useActionParamOpen(ENTITY_ACTION_IDS.hrEmployeeCreate, openCreate)

  const actions = useMemo(() => createHrEmployeeActions(t), [t])
  const runContext = useMemo(() => ({ navigate, onOpenCreate: openCreate }), [navigate, openCreate])

  return (
    <div className='space-y-4'>
      <div className='flex items-center justify-between'>
        <div>
          <h2 className='text-2xl font-semibold tracking-tight'>{t('employees.pageTitle')}</h2>
          <p className='text-muted-foreground'>{t('employees.pageDescription')}</p>
        </div>
        <RegistryActionButton
          action={actions.create}
          record={{}}
          runContext={runContext}
          role={sessionQuery.data?.activeRole ?? undefined}
          variant='default'
          showIcon={false}
        />
      </div>

      <EmployeeTable
        activeRole={sessionQuery.data?.activeRole}
        createOpen={createOpen}
        onCreateOpenChange={setCreateOpen}
      />
    </div>
  )
}
