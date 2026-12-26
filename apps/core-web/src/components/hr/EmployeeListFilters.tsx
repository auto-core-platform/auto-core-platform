import { useTranslation } from 'react-i18next'

import type { EmployeeRole } from '@/api/employees'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  EMPLOYEE_ROLE_FILTERS,
  EMPLOYEE_STATUS_FILTERS,
  type EmployeeStatusFilter,
} from '@/components/hr/employee-list-filters'

const ALL_ROLES = 'all'
const ALL_SITES = 'all'

type EmployeeListFiltersProps = {
  status: EmployeeStatusFilter
  role: EmployeeRole | undefined
  onStatusChange: (status: EmployeeStatusFilter) => void
  onRoleChange: (role: EmployeeRole | undefined) => void
  /** Only for companies with more than one site. */
  sites?: readonly { id: string; name: string }[]
  siteId?: string
  onSiteChange: (siteId: string | undefined) => void
}

export function EmployeeListFilters({ status, role, onStatusChange, onRoleChange, sites, siteId, onSiteChange }: EmployeeListFiltersProps) {
  const { t } = useTranslation('hr')
  const statusLabel = (value: EmployeeStatusFilter) =>
    value === 'active'
      ? t('employees.filters.statusActive')
      : value === 'inactive'
        ? t('employees.filters.statusInactive')
        : t('employees.filters.statusAll')

  return (
    <div className='flex flex-wrap items-center gap-2' data-testid='employee-filters'>
      <Select value={status} onValueChange={(next) => onStatusChange(next as EmployeeStatusFilter)}>
        <SelectTrigger aria-label={t('employees.filters.status')} className='h-11 w-[150px] md:h-8' data-testid='employee-filter-status'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {EMPLOYEE_STATUS_FILTERS.map((value) => (
            <SelectItem key={value} value={value}>{statusLabel(value)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={role ?? ALL_ROLES} onValueChange={(next) => onRoleChange(next === ALL_ROLES ? undefined : (next as EmployeeRole))}>
        <SelectTrigger aria-label={t('employees.filters.role')} className='h-11 w-[170px] md:h-8' data-testid='employee-filter-role'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_ROLES}>{t('employees.filters.roleAll')}</SelectItem>
          {EMPLOYEE_ROLE_FILTERS.map((value) => (
            <SelectItem key={value} value={value}>{t(`employees.roles.${value}` as 'employees.roles.MECHANIC')}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {sites ? (
        <Select value={siteId ?? ALL_SITES} onValueChange={(next) => onSiteChange(next === ALL_SITES ? undefined : next)}>
          <SelectTrigger aria-label={t('employees.filters.site')} className='h-11 w-[170px] md:h-8' data-testid='employee-filter-site'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_SITES}>{t('employees.filters.siteAll')}</SelectItem>
            {sites.map((site) => (
              <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  )
}
