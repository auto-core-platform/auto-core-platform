import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

type EmployeeDuplicateHintProps = {
  duplicate: Employee
  busy: boolean
  onOpen: (employee: Employee) => void
  onReactivate: (employee: Employee) => void
}

/** Shown in the create dialog when the typed name already exists; creating anyway needs the "Trotzdem anlegen" click. */
export function EmployeeDuplicateHint({ duplicate, busy, onOpen, onReactivate }: EmployeeDuplicateHintProps) {
  const { t } = useTranslation('hr')
  return (
    <Alert data-testid='employee-duplicate-hint' className='space-y-2'>
      <p>
        {duplicate.isActive
          ? t('employees.duplicate.active', { name: duplicate.name })
          : t('employees.duplicate.inactive', { name: duplicate.name })}
      </p>
      <div className='flex flex-wrap gap-2'>
        <Button type='button' variant='outline' className='min-h-11' onClick={() => onOpen(duplicate)}>
          {t('employees.duplicate.open')}
        </Button>
        {!duplicate.isActive && (
          <Button type='button' variant='outline' className='min-h-11' disabled={busy} onClick={() => onReactivate(duplicate)}>
            {t('employees.duplicate.reactivate')}
          </Button>
        )}
      </div>
    </Alert>
  )
}
