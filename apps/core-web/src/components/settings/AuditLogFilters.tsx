import { useTranslation } from 'react-i18next'
import type { TenantMember } from '@/api/tenant-members'
import { DateField } from '@/components/ui/date-field'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { auditEntityTypeOptions, type AuditFilterValues, type AuditRangePreset } from './audit-log-query'

const ALL = 'ALL'
const PRESETS: AuditRangePreset[] = ['today', 'week', 'month']
const FIELD = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm max-sm:min-h-11'

function memberLabel(member: TenantMember): string {
  const name = [member.firstName, member.lastName].filter(Boolean).join(' ')
  return name ? `${name} (${member.email})` : member.email
}

type Props = {
  filters: AuditFilterValues
  members: TenantMember[]
  entityTypes?: readonly string[]
  onChange: (id: keyof AuditFilterValues, value: string) => void
  onPreset: (preset: AuditRangePreset) => void
}

export function AuditLogFilters({ filters, members, entityTypes = [], onChange, onPreset }: Props) {
  const { t } = useTranslation('settings')
  const entityTypeLabel = (type: string) => t(`auditLogs.entityTypes.${type}`, { defaultValue: type })
  const entityTypeOptions = auditEntityTypeOptions(entityTypes, filters.entityType)
    .map((type) => ({ type, label: entityTypeLabel(type) }))
    .sort((a, b) => a.label.localeCompare(b.label))
  const hasRange = Boolean(filters.from || filters.to)
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="audit-log-filters">
      <Select value={filters.action || ALL} onValueChange={(value) => onChange('action', value === ALL ? '' : value)}>
        <SelectTrigger className="h-9 w-full max-sm:min-h-11" aria-label={t('auditLogs.filters.action')}>
          <SelectValue placeholder={t('auditLogs.filters.action')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('auditLogs.filters.allActions')}</SelectItem>
          <SelectItem value="UPDATE">{t('auditLogs.filters.update')}</SelectItem>
          <SelectItem value="DELETE">{t('auditLogs.filters.delete')}</SelectItem>
          <SelectItem value="CREATE">{t('auditLogs.filters.create')}</SelectItem>
        </SelectContent>
      </Select>
      <Select value={filters.actor || ALL} onValueChange={(value) => onChange('actor', value === ALL ? '' : value)}>
        <SelectTrigger className="h-9 w-full max-sm:min-h-11" aria-label={t('auditLogs.filters.actor')}>
          <SelectValue placeholder={t('auditLogs.filters.actor')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('auditLogs.filters.allActors')}</SelectItem>
          {members.map((member) => (
            <SelectItem key={member.userId} value={member.userId}>
              {memberLabel(member)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={filters.entityType || ALL}
        onValueChange={(value) => onChange('entityType', value === ALL ? '' : value)}
      >
        <SelectTrigger className="h-9 w-full max-sm:min-h-11" aria-label={t('auditLogs.filters.entityType')}>
          <SelectValue placeholder={t('auditLogs.filters.entityTypePlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('auditLogs.filters.allEntityTypes')}</SelectItem>
          {entityTypeOptions.map(({ type, label }) => (
            <SelectItem key={type} value={type}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <input
        type="search"
        className={FIELD}
        placeholder={t('auditLogs.filters.entityIdPlaceholder')}
        value={filters.entityId}
        onChange={(event) => onChange('entityId', event.target.value)}
        aria-label={t('auditLogs.filters.entityId')}
      />
      <DateField
        value={filters.from}
        onChange={(value) => onChange('from', value)}
        maxDate={filters.to || undefined}
        aria-label={t('auditLogs.filters.from')}
        data-testid="audit-filter-from"
      />
      <DateField
        value={filters.to}
        onChange={(value) => onChange('to', value)}
        minDate={filters.from || undefined}
        aria-label={t('auditLogs.filters.to')}
        data-testid="audit-filter-to"
      />
      <div className="flex flex-wrap gap-2 sm:col-span-2" role="group" aria-label={t('auditLogs.filters.range')}>
        {PRESETS.map((preset) => (
          <Button
            key={preset}
            type="button"
            variant="outline"
            size="sm"
            className="max-sm:min-h-11"
            onClick={() => onPreset(preset)}
          >
            {t(`auditLogs.filters.presets.${preset}`)}
          </Button>
        ))}
        {hasRange && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="max-sm:min-h-11"
            onClick={() => {
              onChange('from', '')
              onChange('to', '')
            }}
          >
            {t('auditLogs.filters.clearRange')}
          </Button>
        )}
      </div>
    </div>
  )
}
