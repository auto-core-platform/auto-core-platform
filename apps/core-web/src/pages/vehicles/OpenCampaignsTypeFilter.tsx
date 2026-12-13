import { useTranslation } from 'react-i18next'
import { useOpenVehicleNotices, type OpenNoticeFilters } from '@/api/vehicle-notices'
import { cn } from '@/lib/utils'

export type OpenCampaignTypeFilter = NonNullable<OpenNoticeFilters['type']>

const TYPE_KEYS = ['ALL', 'RECALL', 'CAMPAIGN'] as const

export function typeFromParam(value: string | null): OpenCampaignTypeFilter | undefined {
  return value === 'RECALL' || value === 'CAMPAIGN' ? value : undefined
}

/** Counts per type for the other active filters; one-row pages, only `total` is read. */
function useTypeCounts(filters: OpenNoticeFilters) {
  const base = { ...filters, type: undefined, page: 1, limit: 1 }
  const all = useOpenVehicleNotices(base).data?.total
  const recall = useOpenVehicleNotices({ ...base, type: 'RECALL' }).data?.total
  const campaign = useOpenVehicleNotices({ ...base, type: 'CAMPAIGN' }).data?.total
  return { ALL: all, RECALL: recall, CAMPAIGN: campaign }
}

/** Segment switch "Alle / Rückrufe / Kampagnen" with counts; the value lives in the URL. */
export function OpenCampaignsTypeFilter({
  value,
  filters,
  onChange,
}: {
  value: OpenCampaignTypeFilter | undefined
  filters: OpenNoticeFilters
  onChange: (value: OpenCampaignTypeFilter | undefined) => void
}) {
  const { t } = useTranslation('vehicles')
  const counts = useTypeCounts(filters)
  const label = (key: (typeof TYPE_KEYS)[number]) => t(`openCampaigns.typeFilter.${key}`)
  return (
    <div role='group' aria-label={t('openCampaigns.typeFilter.label')} className='flex flex-wrap gap-2' data-testid='open-campaigns-type-filter'>
      {TYPE_KEYS.map((key) => {
        const selected = (key === 'ALL' ? undefined : key) === value
        return (
          <button
            key={key}
            type='button'
            aria-pressed={selected}
            onClick={() => onChange(key === 'ALL' ? undefined : key)}
            className={cn(
              'inline-flex min-h-11 items-center justify-center rounded-md border px-3 text-sm font-medium transition-colors hover:bg-accent',
              selected && 'border-primary bg-accent',
            )}
          >
            {counts[key] === undefined ? label(key) : `${label(key)} (${counts[key]})`}
          </button>
        )
      })}
    </div>
  )
}
