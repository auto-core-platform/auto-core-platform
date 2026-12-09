import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

export type SiteOption = { id: string; name: string }

type SiteCheckboxListProps = {
  idPrefix: string
  sites: SiteOption[]
  selectedIds: string[]
  onChange: (siteIds: string[]) => void
  disabled?: boolean
}

/** One checkbox per site (44px rows); `onChange` gets the complete new selection. */
export function SiteCheckboxList({ idPrefix, sites, selectedIds, onChange, disabled }: SiteCheckboxListProps) {
  const { t } = useTranslation('settings')

  if (sites.length === 0) {
    return <p className='text-sm text-muted-foreground'>{t('team.sites.empty')}</p>
  }

  const toggle = (siteId: string, checked: boolean) => {
    onChange(checked ? [...selectedIds, siteId] : selectedIds.filter((id) => id !== siteId))
  }

  return (
    <ul className='space-y-1' data-testid={`${idPrefix}-sites`}>
      {sites.map((site) => (
        <li key={site.id} className='flex min-h-11 items-center gap-3'>
          <Checkbox
            id={`${idPrefix}-${site.id}`}
            checked={selectedIds.includes(site.id)}
            disabled={disabled}
            onCheckedChange={(checked) => toggle(site.id, checked === true)}
          />
          <Label htmlFor={`${idPrefix}-${site.id}`} className='flex min-h-11 flex-1 items-center'>
            {site.name}
          </Label>
        </li>
      ))}
    </ul>
  )
}
