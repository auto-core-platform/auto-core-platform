import { useTranslation } from 'react-i18next'

export type PlannerBayLike = { id: string; name: string; isActive?: boolean; kind?: string }

/** AUT-2136: a deactivated bay that still carries orders is marked, not hidden. AUT-2153: the bay kind follows the name. */
export function plannerBayLabel(bay: PlannerBayLike, inactiveLabel: string, kindLabel?: string): string {
  const named = kindLabel ? `${bay.name} · ${kindLabel}` : bay.name
  return bay.isActive === false ? `${named} (${inactiveLabel})` : named
}

/** Kind label next to a bay name; "other" says nothing. `labels` are the translated kind names. */
export function bayKindLabel(bay: PlannerBayLike, labels: Record<string, string>): string | undefined {
  return bay.kind && bay.kind !== 'OTHER' ? labels[bay.kind] : undefined
}

/** Bays that can take new bookings (inactive ones only exist to keep their orders visible). */
export function bookablePlannerBays<T extends PlannerBayLike>(bays: T[]): T[] {
  return bays.filter((bay) => bay.isActive !== false)
}

/** Translated bay kind names for the planner row headers. */
export function useBayKindLabels(): Record<string, string> {
  const { t } = useTranslation('workshop')
  return {
    LIFT: t('planner.grid.bayKind.LIFT'),
    ALIGNMENT: t('planner.grid.bayKind.ALIGNMENT'),
    WASH: t('planner.grid.bayKind.WASH'),
  }
}
