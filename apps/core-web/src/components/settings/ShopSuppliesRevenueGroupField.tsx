import { useTranslation } from 'react-i18next'

import { useRevenueGroups } from '@/api/useFinance'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** Radix needs a non-empty item value; a group name could be any other short word. */
const NONE = '__none__'

/** AUT-3400: the surcharge's revenue group, chosen from the active groups. `''` means no group. */
export function ShopSuppliesRevenueGroupField({
  value,
  onChange,
  active,
}: {
  value: string
  onChange: (name: string) => void
  active: boolean
}) {
  const { t } = useTranslation('settings')
  // The card stays mounted on every section; only its own section needs the list.
  const groups = useRevenueGroups({ enabled: active })
  const names = (groups.data ?? []).filter((group) => group.is_active).map((group) => group.name)
  const unlisted = value !== '' && !names.includes(value)
  // Only a loaded list can tell that a stored name is wrong.
  const invalid = unlisted && groups.data !== undefined

  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor="shop-supplies-revenue-group">{t('legalEntities.shopSupplies.revenueGroup')}</Label>
      <Select value={value === '' ? NONE : value} onValueChange={(next) => onChange(next === NONE ? '' : next)}>
        <SelectTrigger
          id="shop-supplies-revenue-group"
          className="min-h-11"
          aria-invalid={invalid}
          aria-describedby="shop-supplies-revenue-group-note"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t('legalEntities.shopSupplies.revenueGroupNone')}</SelectItem>
          {unlisted ? (
            <SelectItem value={value} disabled>
              {invalid ? t('legalEntities.shopSupplies.revenueGroupInvalidOption', { name: value }) : value}
            </SelectItem>
          ) : null}
          {names.map((name) => (
            <SelectItem key={name} value={name}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div id="shop-supplies-revenue-group-note" className="space-y-1 text-sm">
        {invalid ? (
          <p role="alert" className="break-words text-destructive">
            {t('legalEntities.shopSupplies.revenueGroupUnknown', { name: value })}
          </p>
        ) : null}
        {groups.isError ? (
          <p role="alert" className="text-destructive">
            {t('legalEntities.shopSupplies.revenueGroupLoadFailed')}
          </p>
        ) : null}
        {value === '' ? (
          <p className="text-muted-foreground">{t('legalEntities.shopSupplies.revenueGroupNoneHint')}</p>
        ) : null}
      </div>
    </div>
  )
}
