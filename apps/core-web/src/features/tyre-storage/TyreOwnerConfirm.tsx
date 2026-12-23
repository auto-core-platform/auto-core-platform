import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { TyreOwnerWarning } from './TyreOwnerWarning'
import type { TyreOwnerNotice } from './tyre-owner'

/** The owner line with the explicit confirmation a hand-out needs. */
export function TyreOwnerConfirm({ notice, confirmed, onConfirmedChange, disabled }: {
  notice: TyreOwnerNotice | null
  confirmed: boolean
  onConfirmedChange: (confirmed: boolean) => void
  disabled?: boolean
}) {
  const { t } = useTranslation('inventory')
  if (!notice) return null
  return (
    <div>
      <TyreOwnerWarning notice={notice} />
      <Label htmlFor="tyre-owner-confirm" className="flex min-h-11 items-center gap-2">
        <Checkbox id="tyre-owner-confirm" checked={confirmed} disabled={disabled} aria-required onCheckedChange={(next) => onConfirmedChange(next === true)} />
        {t('tyreStorage.owner.confirm')}
      </Label>
    </div>
  )
}
