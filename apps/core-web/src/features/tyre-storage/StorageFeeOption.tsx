import { useTranslation } from 'react-i18next'
import { useTyreStorageSettings } from '@/api/tyre-storage'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/format'

/** The fee is offered when an order is chosen, a fee is configured and this season is not billed for the set yet. */
export function useStorageFeeOffer(orderId: string, billedPeriod: string | null | undefined) {
  const { data: settings } = useTyreStorageSettings()
  const cents = settings?.storageFeeCents ?? null
  const offered =
    Boolean(orderId) && cents !== null && (billedPeriod ?? null) !== (settings?.storageFeeCurrentPeriod ?? null)
  return { offered, cents }
}

/** Fee amount to show (null = not offered) and whether the save should bill it. */
export function useStorageFeeChoice(active: boolean, orderId: string, billedPeriod: string | null | undefined, ticked: boolean) {
  const offer = useStorageFeeOffer(orderId, billedPeriod)
  const feeCents = active && offer.offered ? offer.cents : null
  return { feeCents, billFee: feeCents !== null && ticked }
}

type Props = {
  id: string
  cents: number
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

/** Pre-ticked suggestion: the checkbox is the confirmation, unticking skips the position. */
export function StorageFeeOption({ id, cents, checked, disabled, onChange }: Props) {
  const { t } = useTranslation('inventory')
  return (
    <Label htmlFor={id} className="flex min-h-11 items-center gap-2 sm:col-span-2" data-testid="storage-fee-option">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next === true)} />
      {t('tyreStorage.fee.option', { amount: formatCurrency(cents / 100) })}
    </Label>
  )
}
