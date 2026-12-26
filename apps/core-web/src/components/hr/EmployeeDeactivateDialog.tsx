import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { type Employee, useEmployeeOpenOrders, useEmployees } from '@/api/employees'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  getEmployeeLoginLockState,
  type EmployeeLoginAccessContext,
  type EmployeeLoginLockState,
} from '@/components/hr/employee-login-access'
import { filterPeople } from '@/components/hr/employee-search'
import { NameSearchField } from '@/components/hr/NameSearchField'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const UNASSIGN = '__UNASSIGN__'

type EmployeeDeactivateDialogProps = {
  employee: Employee | null
  loginAccess?: EmployeeLoginAccessContext
  /** AUT-3050: same open-orders handover, asked when the role changes away from mechanic. */
  roleChange?: boolean
  onCancel: () => void
  /** `reassignTo`: employee id to hand open orders to, `null` to clear the assignment. */
  onConfirm: (id: string, reassignTo: string | null | undefined, lockLogin?: boolean) => void
}

export function EmployeeDeactivateDialog({ employee, ...rest }: EmployeeDeactivateDialogProps) {
  return employee ? <DeactivateDialogContent employee={employee} {...rest} /> : null
}

const BLOCKED_REASON_KEYS = {
  self: 'employees.deactivateDialog.loginLockSelf',
  ownerOnly: 'employees.deactivateDialog.loginLockOwnerOnly',
  lastAdmin: 'employees.deactivateDialog.loginLockLastAdmin',
} as const

const DIALOG_VARIANTS = {
  deactivate: {
    title: 'employees.deactivateDialog.title',
    confirm: 'employees.deactivateDialog.confirm',
    button: 'destructive',
    testId: 'employee-deactivate-dialog',
  },
  roleChange: {
    title: 'employees.roleChangeDialog.title',
    confirm: 'employees.roleChangeDialog.confirm',
    button: 'default',
    testId: 'employee-role-change-dialog',
  },
} as const

function LoginLockSection({
  lockState,
  lockLogin,
  onLockLoginChange,
}: {
  lockState: EmployeeLoginLockState
  lockLogin: boolean
  onLockLoginChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('hr')
  if (lockState.kind === 'none') return null
  if (lockState.kind === 'already_locked') {
    return (
      <p className='[overflow-wrap:anywhere] text-sm text-muted-foreground' data-testid='employee-deactivate-login-already-locked'>
        {t('employees.deactivateDialog.loginAlreadyLocked', { email: lockState.email ?? '' })}
      </p>
    )
  }
  if (lockState.kind === 'no_permission') {
    return (
      <p className='[overflow-wrap:anywhere] text-sm text-muted-foreground' data-testid='employee-deactivate-login-hint'>
        {t('employees.deactivateDialog.loginLockAdminOnly', { email: lockState.email ?? '' })}
      </p>
    )
  }
  if (lockState.kind === 'blocked') {
    return (
      <p className='[overflow-wrap:anywhere] text-sm text-muted-foreground' data-testid='employee-deactivate-login-blocked'>
        {t(BLOCKED_REASON_KEYS[lockState.reason], { email: lockState.email ?? '' })}
      </p>
    )
  }
  return (
    <div
      className='flex min-h-11 items-center gap-3 rounded-md border border-border/60 px-3 py-2'
      data-testid='employee-deactivate-lock-login'
    >
      <Checkbox
        id='employee-deactivate-lock-login'
        checked={lockLogin}
        onCheckedChange={(checked) => onLockLoginChange(checked === true)}
      />
      <Label
        htmlFor='employee-deactivate-lock-login'
        className='min-w-0 cursor-pointer [overflow-wrap:anywhere] text-sm font-normal leading-snug'
      >
        {lockState.email
          ? t('employees.deactivateDialog.lockLogin', { email: lockState.email })
          : t('employees.deactivateDialog.lockLoginNoEmail')}
      </Label>
    </div>
  )
}

function DeactivateDialogContent({
  employee,
  loginAccess,
  roleChange,
  onCancel,
  onConfirm,
}: EmployeeDeactivateDialogProps & { employee: Employee }) {
  const { t } = useTranslation(['hr', 'common'])
  const openOrdersQuery = useEmployeeOpenOrders(employee.id)
  const mechanicsQuery = useEmployees({ role: 'MECHANIC', limit: 100, fetchAll: true })
  const [target, setTarget] = React.useState(UNASSIGN)
  const [lockLogin, setLockLogin] = React.useState(true)
  const [term, setTerm] = React.useState('')

  const orders = openOrdersQuery.data?.orders ?? []
  const count = openOrdersQuery.data?.count ?? 0
  const candidates = (mechanicsQuery.data?.data ?? []).filter((mechanic) => mechanic.id !== employee.id)
  const { matches, options } = filterPeople(candidates, term, target)
  const ready = !openOrdersQuery.isLoading && !openOrdersQuery.isError
  const variant = DIALOG_VARIANTS[roleChange ? 'roleChange' : 'deactivate']
  // A role change leaves the login as it is.
  const lockState: EmployeeLoginLockState = roleChange
    ? { kind: 'none' }
    : getEmployeeLoginLockState(employee, loginAccess)

  const confirm = () => {
    const reassignTo = count === 0 ? undefined : target === UNASSIGN ? null : target
    if (lockState.kind === 'allowed') {
      return onConfirm(employee.id, reassignTo, lockLogin)
    }
    onConfirm(employee.id, reassignTo)
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid={variant.testId}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(variant.title, { name: employee.name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {openOrdersQuery.isLoading && t('employees.deactivateDialog.loading')}
            {openOrdersQuery.isError && t('employees.deactivateDialog.loadFailed')}
            {ready &&
              (count === 0
                ? t('employees.deactivateDialog.noOpenOrders')
                : t('employees.deactivateDialog.openOrders', { count }))}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {ready && count > 0 && (
          <div className='space-y-3'>
            <ul className='space-y-1 text-sm' data-testid='employee-deactivate-orders'>
              {orders.map((order) => (
                <li key={order.id} className='flex justify-between gap-2'>
                  <span className='font-medium'>{order.orderNumber}</span>
                  <span className='text-muted-foreground'>{t(`employees.deactivateDialog.status.${order.status}`)}</span>
                </li>
              ))}
            </ul>
            <div className='space-y-2'>
              <Label htmlFor='employee-deactivate-target'>{t('employees.deactivateDialog.handover')}</Label>
              <NameSearchField
                label={t('nameSearch.label')}
                value={term}
                onChange={setTerm}
                matchCount={matches.length}
                onPickOnly={() => setTarget(matches[0].id)}
              />
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger id='employee-deactivate-target' className='min-h-11 w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNASSIGN}>{t('employees.deactivateDialog.unassign')}</SelectItem>
                  {options.map((mechanic) => (
                    <SelectItem key={mechanic.id} value={mechanic.id}>
                      {mechanic.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        <LoginLockSection lockState={lockState} lockLogin={lockLogin} onLockLoginChange={setLockLogin} />

        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('common:actions.cancel')}</AlertDialogCancel>
          <Button variant={variant.button} className='min-h-11' disabled={!ready} onClick={confirm}>
            {t(variant.confirm)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
