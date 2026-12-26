import { useTranslation } from 'react-i18next'

import type { EmployeeRole } from '@/api/employees'
import { defaultPlannable } from '@/components/hr/employee-plannable'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

type EmployeePlannableFieldProps = {
  id: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

/** "Plannable in the workshop" with the note where the capacity share is set (AUT-3066). */
export function EmployeePlannableField({ id, checked, disabled, onChange }: EmployeePlannableFieldProps) {
  const { t } = useTranslation('hr')
  return (
    <div>
      <div className='flex min-h-11 items-center gap-3'>
        <Checkbox
          id={id}
          checked={checked}
          disabled={disabled}
          aria-describedby={`${id}-note`}
          onCheckedChange={(value) => onChange(value === true)}
        />
        <Label htmlFor={id} className='flex min-h-11 flex-1 cursor-pointer items-center'>
          {t('employees.plannable.label')}
        </Label>
      </div>
      <p id={`${id}-note`} className='text-xs text-muted-foreground'>
        {t('employees.plannable.note')}
      </p>
    </div>
  )
}

/** Create dialog: untouched (undefined) shows the default of the chosen role. */
export function NewEmployeePlannableField({
  role,
  value,
  onChange,
}: {
  role: EmployeeRole
  value: boolean | undefined
  onChange: (value: boolean) => void
}) {
  return <EmployeePlannableField id='employee-plannable' checked={value ?? defaultPlannable(role)} onChange={onChange} />
}
