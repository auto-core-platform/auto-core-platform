import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { tyreOwnerText, type TyreOwnerNotice } from './tyre-owner'

/** Red owner line; with `onConfirmedChange` also the explicit confirmation a hand-out needs. */
export function TyreOwnerWarning({ notice, confirmed = false, onConfirmedChange, disabled, id = 'tyre-owner-confirm' }: {
  notice: TyreOwnerNotice | null
  confirmed?: boolean
  onConfirmedChange?: (confirmed: boolean) => void
  disabled?: boolean
  id?: string
}) {
  const { t } = useTranslation('inventory')
  if (!notice) return null
  return (
    <div data-testid="tyre-owner-warning">
      <p role="alert" className="text-sm font-medium text-destructive">{tyreOwnerText(notice, t)}</p>
      {onConfirmedChange ? (
        <Label htmlFor={id} className="flex min-h-11 items-center gap-2">
          <Checkbox id={id} checked={confirmed} disabled={disabled} aria-required onCheckedChange={(next) => onConfirmedChange(next === true)} />
          {t('tyreStorage.owner.confirm')}
        </Label>
      ) : null}
    </div>
  )
}
