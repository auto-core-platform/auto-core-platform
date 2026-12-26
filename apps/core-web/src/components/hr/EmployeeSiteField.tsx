import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

type EmployeeSiteFieldProps = {
  /** False in a company with one site. */
  show: boolean
  sites: readonly { id: string; name: string }[]
  value: string
  onChange: (siteId: string) => void
}

export function EmployeeSiteField({ show, sites, value, onChange }: EmployeeSiteFieldProps) {
  const { t } = useTranslation('hr')
  if (!show) return null
  return (
    <div className='space-y-2'>
      <Label htmlFor='employee-site'>{t('employees.createDialog.site')}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id='employee-site' className='h-11 data-[size=default]:h-11'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sites.map((site) => (
            <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
