import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { vehicleDetailQueryOptions } from '@/api/vehicles'
import type { components } from '@/api/generated/openapi'

export type PickerlNextSuggestion = components['schemas']['PickerlNextSuggestionDto']

type VehicleWithPickerlDue = { pickerl_due?: components['schemas']['PickerlDueDto'] }

/** Suggested plaque month computed by the API (rule set, vehicle age, tolerance). */
export function useNextPickerlSuggestion(vehicleId: string, enabled: boolean) {
  const query = useQuery({
    ...vehicleDetailQueryOptions<VehicleWithPickerlDue>(vehicleId),
    enabled: enabled && Boolean(vehicleId),
  })
  return query.data?.pickerl_due?.next_suggestion ?? null
}

export function pickerlSuggestionReason(
  t: TFunction<['vehicles', 'common']>,
  suggestion: PickerlNextSuggestion,
): string {
  const month = String(suggestion.month).padStart(2, '0')
  switch (suggestion.reason) {
    case 'TOLERANCE_MONTH_KEPT':
      return t('vehicles:recordPickerlDialog.reason.toleranceMonthKept', { month })
    case 'ANNUAL_BY_VEHICLE_AGE':
      return t('vehicles:recordPickerlDialog.reason.annualByAge', {
        years: suggestion.annual_from_age_years ?? 0,
      })
    default:
      return t('vehicles:recordPickerlDialog.reason.interval', {
        count: suggestion.interval_years,
      })
  }
}
