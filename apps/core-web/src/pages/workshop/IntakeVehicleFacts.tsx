import { useTranslation } from 'react-i18next'
import { Phone } from 'lucide-react'
import { formatDate, formatOdometerKm } from '@/lib/format'
import type { WorkshopSearchResponse } from '@/api/types'

type SearchVehicle = WorkshopSearchResponse['data']['vehicles'][number]

const LINK_CLASS = 'inline-flex min-h-11 items-center gap-1.5 text-primary underline-offset-4 hover:underline md:min-h-0'

/** Phone of a hit as a `tel:` link; empty values render the shared placeholder. */
export function IntakePhoneLink({ phone }: { phone: string | null | undefined }) {
  const { t } = useTranslation('common')
  const value = phone?.trim()
  if (!value) return <span className="text-muted-foreground">{t('placeholders.missing')}</span>
  return (
    <a href={`tel:${value}`} className={LINK_CLASS} data-testid="intake-phone-link">
      <Phone className="h-3.5 w-3.5 shrink-0" />
      <span>{value}</span>
    </a>
  )
}

/** "Letzter Besuch: 02.05.2026 · 120.500 km"; renders nothing when the vehicle has no finished order. */
export function IntakeLastVisit({ visit }: { visit: SearchVehicle['last_visit'] | undefined }) {
  const { t } = useTranslation('workshop')
  if (!visit) return null
  const date = formatDate(visit.date)
  return (
    <div className="text-sm text-muted-foreground" data-testid="intake-last-visit">
      {visit.odometer == null
        ? t('intakeDashboard.lastVisit', { date })
        : t('intakeDashboard.lastVisitKm', { date, km: formatOdometerKm(visit.odometer) })}
    </div>
  )
}

/** Plate first, as the counter names it; the "without plate" label when empty. */
export function IntakePlate({ plate, className }: { plate: string | null | undefined, className?: string }) {
  const { t } = useTranslation('workshop')
  const value = plate?.trim()
  return <span className={className}>{value || t('intakeDashboard.noPlate')}</span>
}

/** "Skoda Octavia (2020)", year after the name. */
export function formatMakeModelYear(vehicle: Pick<SearchVehicle, 'make' | 'model' | 'year'>): string {
  const name = [vehicle.make?.trim(), vehicle.model?.trim()].filter(Boolean).join(' ')
  return Number(vehicle.year) > 0 ? `${name} (${vehicle.year})`.trim() : name
}
