import { useTranslation } from 'react-i18next'
import type { TyreSet } from '@/api/tyre-storage'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

type Props = {
  sets: TyreSet[]
  confirmed: boolean
  showErrors: boolean
  onConfirm: (confirmed: boolean) => void
  onReuse: (set: TyreSet) => void
}

function placeOf(set: TyreSet): string {
  return [set.locationCode, set.binLabel].filter(Boolean).join(' · ')
}

/** Step 1: sets of the vehicle in the chosen season. On vehicle → store again; already stored → confirm a duplicate. */
export function SameSeasonSets({ sets, confirmed, showErrors, onConfirm, onReuse }: Props) {
  const { t } = useTranslation('inventory')
  if (sets.length === 0) return null
  const needsConfirm = sets.some((set) => set.status === 'IN_STORAGE')
  const missing = showErrors && needsConfirm && !confirmed
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="same-season-sets" role="status" data-invalid={missing ? 'true' : undefined}>
      <p className="text-sm font-medium">{t('tyreStorage.einlagern.sameSeason.sameSeasonTitle')}</p>
      <ul className="space-y-2">
        {sets.map((set) => (
          <li key={set.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              {set.number} · {set.label} ·{' '}
              {set.status === 'IN_STORAGE'
                ? t('tyreStorage.einlagern.sameSeason.alreadyStored', { place: placeOf(set) || t('tyreStorage.einlagern.sameSeason.inStorage') })
                : t('tyreStorage.einlagern.sameSeason.onVehicle')}
            </span>
            {set.status === 'ON_VEHICLE' && (
              <Button type="button" variant="outline" className="min-h-11" data-action-id="tyreSet.checkIn" onClick={() => onReuse(set)}>
                {t('tyreStorage.einlagern.sameSeason.reuse')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {needsConfirm && (
        <div className="flex min-h-11 items-center gap-2">
          <Checkbox id="einlagern-duplicate" checked={confirmed} aria-invalid={missing}
            onCheckedChange={(checked) => onConfirm(checked === true)} />
          <Label htmlFor="einlagern-duplicate">{t('tyreStorage.einlagern.sameSeason.confirmDuplicate')}</Label>
        </div>
      )}
      {missing && <p className="text-sm text-destructive">{t('tyreStorage.einlagern.required')}</p>}
    </div>
  )
}
