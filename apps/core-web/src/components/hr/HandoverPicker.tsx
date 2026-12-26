import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { Employee } from '@/api/employees'
import { UNASSIGN, type HandoverGroup } from '@/components/hr/employee-handover'
import { filterPeople } from '@/components/hr/employee-search'
import { NameSearchField } from '@/components/hr/NameSearchField'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

type HandoverPickerProps = {
  group: HandoverGroup
  /** True when the orders are at several sites, so each picker names its site. */
  perSite: boolean
  mechanics: Employee[]
  value: string
  onChange: (value: string) => void
}

export function HandoverPicker({ group, perSite, mechanics, value, onChange }: HandoverPickerProps) {
  const { t } = useTranslation('hr')
  const [term, setTerm] = React.useState('')
  const id = `employee-deactivate-target-${group.key}`
  const candidates = group.mechanicIds
    ? mechanics.filter((mechanic) => group.mechanicIds?.includes(mechanic.id))
    : mechanics
  const { matches, options } = filterPeople(candidates, term, value)
  const site = group.siteName ?? t('employees.deactivateDialog.noSite')
  const label = perSite
    ? t('employees.deactivateDialog.handoverSite', { site, count: group.count })
    : t('employees.deactivateDialog.handover')

  return (
    <div className='space-y-2'>
      <Label htmlFor={id} className='[overflow-wrap:anywhere]'>{label}</Label>
      <NameSearchField
        label={perSite ? `${t('nameSearch.label')} (${site})` : t('nameSearch.label')}
        value={term}
        onChange={setTerm}
        matchCount={matches.length}
        onPickOnly={() => onChange(matches[0].id)}
      />
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className='min-h-11 w-full'>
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
      {group.mechanicIds && candidates.length === 0 && (
        <p className='text-sm text-muted-foreground'>{t('employees.deactivateDialog.noSiteMechanic')}</p>
      )}
    </div>
  )
}
