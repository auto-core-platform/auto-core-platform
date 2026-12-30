import { useTranslation } from 'react-i18next'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ReceivablesFilter } from '@/lib/receivables-filter'
import { useReceivablesScope, type ScopeOption } from './use-receivables-scope'

const ALL = 'all'

function ScopeSelect({
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  label: string
  allLabel: string
  value: string | undefined
  options: ScopeOption[]
  onChange: (value: string | undefined) => void
}) {
  if (options.length === 0) return null
  return (
    <Select value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? undefined : next)}>
      <SelectTrigger className='min-h-11 w-full sm:w-48' aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Site and company filter; each appears only with more than one entry. */
export function ReceivablesScopeFilters({
  filter,
  onPatch,
}: {
  filter: ReceivablesFilter
  onPatch: (next: Partial<ReceivablesFilter>) => void
}) {
  const { t } = useTranslation('finance')
  const { sites, companies } = useReceivablesScope()
  return (
    <>
      <ScopeSelect
        label={t('receivables.filters.site')}
        allLabel={t('receivables.filters.allSites')}
        value={filter.siteId}
        options={sites}
        onChange={(siteId) => onPatch({ siteId })}
      />
      <ScopeSelect
        label={t('receivables.filters.company')}
        allLabel={t('receivables.filters.allCompanies')}
        value={filter.legalEntityId}
        options={companies}
        onChange={(legalEntityId) => onPatch({ legalEntityId })}
      />
    </>
  )
}

/** "All sites" above the sums; a site or company filter narrows them, so the note is left out then. */
export function ReceivablesScopeNote({ filter }: { filter: ReceivablesFilter }) {
  return filter.siteId || filter.legalEntityId ? null : <ListSiteScopeNote />
}
