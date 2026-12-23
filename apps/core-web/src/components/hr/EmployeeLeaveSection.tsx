import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import { EmployeeLeaveProrationNote } from '@/components/hr/EmployeeLeaveProrationNote'
import { EmployeeLeaveServiceSection } from '@/components/hr/EmployeeLeaveServiceSection'
import { LeaveMinutesSummary } from '@/components/hr/LeaveMinutesSummary'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type EmployeeLeaveSectionProps = {
  employee: Employee
  canEdit: boolean
  saving: boolean
  avgMinutes: number
  allowanceDays: string
  onAllowanceDaysChange: (value: string) => void
  carryoverDays: string
  onCarryoverChange: (value: string) => void
  dirty: boolean
  onSave: () => void
  onServiceDateDirtyChange: (dirty: boolean) => void
}

/** Allowance and carryover are stored together by one button. */
export function EmployeeLeaveSection({
  employee,
  canEdit,
  saving,
  avgMinutes,
  allowanceDays,
  onAllowanceDaysChange,
  carryoverDays,
  onCarryoverChange,
  dirty,
  onSave,
  onServiceDateDirtyChange,
}: EmployeeLeaveSectionProps) {
  const { t } = useTranslation('hr')

  return (
    <>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1'>
          <Label>{t('employees.detailSheet.leaveAllowance')}</Label>
          <p className='text-sm'>
            <LeaveMinutesSummary minutes={employee.annualLeaveMinutes} avgMinutesPerWorkday={avgMinutes} />
          </p>
        </div>
        <div className='space-y-1'>
          <Label>{t('employees.detailSheet.remaining')}</Label>
          <p className='text-sm'>
            <LeaveMinutesSummary minutes={employee.remainingLeaveMinutes} avgMinutesPerWorkday={avgMinutes} />
          </p>
        </div>
        <EmployeeLeaveProrationNote
          hiredOn={employee.hiredOn}
          leaveBalanceYear={employee.leaveBalanceYear}
          leaveEntitlementMonths={employee.leaveEntitlementMonths}
          annualLeaveMinutes={employee.annualLeaveMinutes}
          avgMinutes={avgMinutes}
        />
      </div>

      {canEdit ? (
        <EmployeeLeaveServiceSection key={employee.id} employee={employee} onDirtyChange={onServiceDateDirtyChange} />
      ) : null}

      {canEdit ? (
        <div className='space-y-2'>
          <Label htmlFor='employee-allowance-days'>{t('employees.detailSheet.allowanceDays')}</Label>
          <Input
            id='employee-allowance-days'
            type='number'
            min={0}
            step='any'
            className='h-11'
            placeholder={t('employees.detailSheet.allowanceDaysPlaceholder')}
            value={allowanceDays}
            onChange={(event) => onAllowanceDaysChange(event.target.value)}
          />
        </div>
      ) : null}

      <div className='space-y-2'>
        <Label htmlFor='employee-carryover-days'>{t('employees.detailSheet.carryover')}</Label>
        <Input
          id='employee-carryover-days'
          type='number'
          min={0}
          step='any'
          className='h-11'
          value={carryoverDays}
          aria-label={t('employees.detailSheet.carryoverAria')}
          disabled={!canEdit || saving}
          onChange={(event) => onCarryoverChange(event.target.value)}
        />
      </div>

      {canEdit ? (
        <Button type='button' className='min-h-11' disabled={!dirty || saving} onClick={onSave}>
          {saving ? t('employees.createDialog.saving') : t('employees.detailSheet.saveLeave')}
        </Button>
      ) : null}
    </>
  )
}
