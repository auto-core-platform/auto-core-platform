import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'

/** One click: sell without customer data. */
export function WalkInSaleToggle({
  checked,
  pending,
  onCheckedChange,
}: {
  checked: boolean
  pending: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('sales')
  return (
    <label className="col-span-full flex min-h-11 w-fit cursor-pointer items-center gap-3 text-sm font-medium">
      <Checkbox
        checked={checked}
        disabled={pending}
        onCheckedChange={(next) => onCheckedChange(next === true)}
        data-testid="walk-in-toggle"
      />
      {t('orders.walkIn.toggle')}
    </label>
  )
}
