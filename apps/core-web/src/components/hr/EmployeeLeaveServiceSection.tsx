import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { type Employee, useUpdateEmployee } from '@/api/employees'
import { usePatchLeaveBalance } from '@/api/hr'
import { DateField } from '@/components/ui/date-field'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { createHrEmployeeLeaveActions } from '@/features/actions/hr-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format/display'
import { approxLeaveDays } from '@/lib/hr-leave-minutes'

type Props = {
  employee: Employee
  onDirtyChange: (dirty: boolean) => void
}

function useLeaveServiceControls(employee: Employee, onDirtyChange: Props['onDirtyChange']) {
  const { t } = useTranslation('hr')
  const updateEmployee = useUpdateEmployee()
  const patchBalance = usePatchLeaveBalance()
  const saved = employee.leaveServiceFrom ?? employee.hiredOn ?? ''
  const [draft, setDraft] = React.useState<string | null>(null)
  const value = draft ?? saved
  const dirty = draft !== null && draft !== saved
  React.useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])

  const days =
    employee.leaveRaiseMinutes == null
      ? null
      : approxLeaveDays(employee.leaveRaiseMinutes, employee.averageWorkdayMinutes)
  const raiseDays = days === null ? null : formatNumber(days, { maximumFractionDigits: 1 })

  const { mutateAsync: updateAsync } = updateEmployee
  const { mutateAsync: patchAsync } = patchBalance
  const context = React.useMemo(
    () => ({
      onSaveServiceDate: () => {
        // An emptied field or the hire date itself both mean: count from the hire date.
        const leaveServiceFrom = value && value !== employee.hiredOn ? value : null
        void updateAsync({ id: employee.id, data: { leaveServiceFrom } })
          .then(() => {
            setDraft(null)
            toast.success(t('employees.detailSheet.serviceFromSaved'))
          })
          .catch((error: unknown) => toast.error(getErrorMessage(error, t('employees.detailSheet.serviceFromFailed'))))
      },
      onRaise: () => {
        if (employee.leaveRaiseMinutes == null) return
        void patchAsync({
          employeeId: employee.id,
          data: { year: employee.leaveBalanceYear, allowanceMinutes: employee.leaveRaiseMinutes },
        })
          .then(() => toast.success(t('employees.detailSheet.raiseSaved')))
          .catch((error: unknown) => toast.error(getErrorMessage(error, t('employees.detailSheet.raiseFailed'))))
      },
    }),
    [employee.hiredOn, employee.id, employee.leaveBalanceYear, employee.leaveRaiseMinutes, patchAsync, t, updateAsync, value],
  )
  const record = React.useMemo(() => ({ raiseDays, serviceDateDirty: dirty }), [dirty, raiseDays])
  return { value, setDraft, dirty, raiseDays, context, record, saving: updateEmployee.isPending || patchBalance.isPending }
}

function LeaveServiceControls({ employee, onDirtyChange }: Props) {
  const { t } = useTranslation('hr')
  const access = useAccess()
  const controls = useLeaveServiceControls(employee, onDirtyChange)
  const [invalidDate, setInvalidDate] = React.useState(false)
  const actions = React.useMemo(() => createHrEmployeeLeaveActions(t), [t])
  const definitions = React.useMemo(() => [actions.raise, actions.saveServiceDate], [actions])
  usePublishPageActions(definitions, controls.record, controls.context, access)
  const buttonProps = { record: controls.record, runContext: controls.context, access, showIcon: false, className: 'min-h-11', loading: controls.saving }

  return (
    <div className='space-y-2'>
      <Label htmlFor='employee-leave-service-from'>{t('employees.detailSheet.serviceFrom')}</Label>
      <div className='flex flex-wrap items-center gap-2'>
        <div className='w-full sm:w-56'>
          <DateField
            id='employee-leave-service-from'
            className='h-11'
            value={controls.value}
            onChange={controls.setDraft}
            onInvalidChange={setInvalidDate}
          />
        </div>
        {controls.dirty && !invalidDate ? <RegistryActionButton action={actions.saveServiceDate} {...buttonProps} /> : null}
      </div>
      {controls.raiseDays !== null ? (
        <div className='flex flex-wrap items-center gap-2' data-testid='employee-leave-raise'>
          <RegistryActionButton action={actions.raise} {...buttonProps} />
          <InfoHint label={t('employees.detailSheet.raiseHintLabel')}>{t('employees.detailSheet.raiseHint')}</InfoHint>
        </div>
      ) : null}
    </div>
  )
}

/** Austria only: service time for the 36 Werktage after 25 years, with the one-click suggestion (AUT-4241). */
export function EmployeeLeaveServiceSection(props: Props) {
  if (props.employee.leaveCountry !== 'AT') return null
  return <LeaveServiceControls {...props} />
}
