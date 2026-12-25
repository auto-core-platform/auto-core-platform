import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { filterPeople } from './employee-search'
import { NameSearchField } from './NameSearchField'

type ClockEmployeeSelectProps = {
  employees: readonly { id: string; name: string; isActive: boolean }[]
  value: string
  disabled: boolean
  onChange: (employeeId: string) => void
}

/** Person picker of the clock page: a name search narrowing the select. */
export function ClockEmployeeSelect({ employees, value, disabled, onChange }: ClockEmployeeSelectProps) {
  const { t } = useTranslation('hr')
  const [term, setTerm] = useState('')
  const { matches, options } = filterPeople(employees, term, value)

  return (
    <div className='space-y-1'>
      <label htmlFor='attendance-employee' className='text-sm font-medium'>{t('clock.employee')}</label>
      <NameSearchField
        label={t('nameSearch.label')}
        value={term}
        onChange={setTerm}
        matchCount={matches.length}
        onPickOnly={() => onChange(matches[0].id)}
      />
      <select data-list-filter
        id='attendance-employee'
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className='flex h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-base max-lg:min-h-11 pointer-coarse:min-h-11 sm:w-auto sm:min-w-48 md:text-sm'
      >
        {!value ? <option value='' disabled>{t('clock.employeeNotFound.placeholder')}</option> : null}
        {options.map((employee) => (
          <option key={employee.id} value={employee.id}>
            {employee.isActive ? employee.name : `${employee.name} (${t('clock.inactiveSuffix')})`}
          </option>
        ))}
      </select>
    </div>
  )
}
