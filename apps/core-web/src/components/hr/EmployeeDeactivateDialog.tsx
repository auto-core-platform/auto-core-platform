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
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const UNASSIGN = '__UNASSIGN__'

type EmployeeDeactivateDialogProps = {
  employee: Employee | null
  onCancel: () => void
  /** `reassignTo`: employee id to hand open orders to, `null` to clear the assignment. */
  onConfirm: (id: string, reassignTo: string | null | undefined) => void
}

export function EmployeeDeactivateDialog({ employee, ...rest }: EmployeeDeactivateDialogProps) {
  return employee ? <DeactivateDialogContent employee={employee} {...rest} /> : null
}

function DeactivateDialogContent({
  employee,
  onCancel,
  onConfirm,
}: EmployeeDeactivateDialogProps & { employee: Employee }) {
  const { t } = useTranslation(['hr', 'common'])
  const openOrdersQuery = useEmployeeOpenOrders(employee.id)
  const mechanicsQuery = useEmployees({ role: 'MECHANIC', limit: 100 })
  const [target, setTarget] = React.useState(UNASSIGN)

  const orders = openOrdersQuery.data?.orders ?? []
  const count = openOrdersQuery.data?.count ?? 0
  const candidates = (mechanicsQuery.data?.data ?? []).filter((mechanic) => mechanic.id !== employee.id)
  const ready = !openOrdersQuery.isLoading && !openOrdersQuery.isError

  const confirm = () => {
    if (count === 0) return onConfirm(employee.id, undefined)
    onConfirm(employee.id, target === UNASSIGN ? null : target)
  }

  return (
    <AlertDialog open onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent data-testid='employee-deactivate-dialog'>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('employees.deactivateDialog.title', { name: employee.name })}</AlertDialogTitle>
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
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger id='employee-deactivate-target' className='min-h-11 w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNASSIGN}>{t('employees.deactivateDialog.unassign')}</SelectItem>
                  {candidates.map((mechanic) => (
                    <SelectItem key={mechanic.id} value={mechanic.id}>
                      {mechanic.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel className='min-h-11'>{t('common:actions.cancel')}</AlertDialogCancel>
          <Button variant='destructive' className='min-h-11' disabled={!ready} onClick={confirm}>
            {t('employees.deactivateDialog.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
