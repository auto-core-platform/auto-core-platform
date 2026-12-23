import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import { getEmployeeLoginUnlockState } from '@/components/hr/employee-login-access'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

type EmployeeActivateDialogProps = {
  employee: Employee | null
  canManageMembers: boolean
  onCancel: () => void
  onConfirm: (id: string, unlockLogin?: boolean) => void
}

export function EmployeeActivateDialog({ employee, ...rest }: EmployeeActivateDialogProps) {
  return employee ? <ActivateDialogContent employee={employee} {...rest} /> : null
}

function ActivateDialogContent({
  employee,
  canManageMembers,
  onCancel,
  onConfirm,
}: EmployeeActivateDialogProps & { employee: Employee }) {
  const { t } = useTranslation(['hr', 'common'])
  const [unlockLogin, setUnlockLogin] = React.useState(true)
  const unlockState = getEmployeeLoginUnlockState(employee, { canManageMembers })

  const confirm = () => {
    if (unlockState.kind === 'allowed') {
      return onConfirm(employee.id, unlockLogin)
    }
    onConfirm(employee.id)
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid='employee-activate-dialog'>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('employees.activateDialog.title', { name: employee.name })}</AlertDialogTitle>
          <AlertDialogDescription className='[overflow-wrap:anywhere]'>
            {t('employees.activateDialog.loginLockedNotice')}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {unlockState.kind === 'allowed' && (
          <div
            className='flex min-h-11 items-center gap-3 rounded-md border border-border/60 px-3 py-2'
            data-testid='employee-activate-unlock-login'
          >
            <Checkbox
              id='employee-activate-unlock-login'
              checked={unlockLogin}
              onCheckedChange={(checked) => setUnlockLogin(checked === true)}
            />
            <Label
              htmlFor='employee-activate-unlock-login'
              className='min-w-0 cursor-pointer [overflow-wrap:anywhere] text-sm font-normal leading-snug'
            >
              {unlockState.email
                ? t('employees.activateDialog.unlockLogin', { email: unlockState.email })
                : t('employees.activateDialog.unlockLoginNoEmail')}
            </Label>
          </div>
        )}

        {unlockState.kind === 'no_permission' && (
          <p className='[overflow-wrap:anywhere] text-sm text-muted-foreground' data-testid='employee-activate-login-hint'>
            {unlockState.email
              ? t('employees.activateDialog.unlockLoginAdminOnly', { email: unlockState.email })
              : t('employees.activateDialog.unlockLoginAdminOnlyNoEmail')}
          </p>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('common:actions.cancel')}</AlertDialogCancel>
          <Button className='min-h-11' onClick={confirm}>
            {t('employees.activateDialog.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
