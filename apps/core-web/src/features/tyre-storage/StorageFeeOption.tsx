import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { canBillTyreStorageFee } from '@/features/actions/action-role-predicates'
import { useTyreStorageSettings } from '@/api/tyre-storage'
import { useWorkshopOrderVatRates } from '@/api/workshop'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/format'
import { computeMoneyTotals } from '@/lib/money'

/** The fee is offered when an order is chosen, a fee is configured and the set does not already have it (a new set never has). */
export function useStorageFeeOffer(orderId: string, feeOpen: boolean | undefined) {
  const { data: settings } = useTyreStorageSettings()
  const cents = settings?.storageFeeCents ?? null
  const offered = Boolean(orderId) && cents !== null && (feeOpen ?? true)
  return { offered, cents }
}

/** Fee amount to show (null = not offered) and whether the save should bill it. */
export function useStorageFeeChoice(active: boolean, orderId: string, feeOpen: boolean | undefined, ticked: boolean) {
  const offer = useStorageFeeOffer(orderId, feeOpen)
  const mayBill = canBillTyreStorageFee(useAccess())
  const feeCents = active && mayBill && offer.offered ? offer.cents : null
  return { feeCents, billFee: feeCents !== null && ticked }
}

/** Fee as shown in the dialogs: gross at the VAT rate of the order's invoice, net only until that rate is known. */
export function useStorageFeeAmountLabel(orderId: string, cents: number | null | undefined): string | null {
  const { t } = useTranslation('inventory')
  const { data: rates } = useWorkshopOrderVatRates(orderId || undefined)
  if (cents == null) return null
  const net = formatCurrency(cents / 100)
  const taxRate = Number(rates?.FEE ?? Number.NaN)
  if (!Number.isFinite(taxRate)) return t('tyreStorage.fee.amountNet', { net })
  const { grossCents } = computeMoneyTotals([{ id: 'fee', quantity: 1, unitPrice: cents / 100, taxRate }])
  return t('tyreStorage.fee.amountGross', { net, gross: formatCurrency(grossCents / 100) })
}

type Props = {
  id: string
  orderId: string
  cents: number
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

/** Pre-ticked suggestion: the checkbox is the confirmation, unticking skips the position. */
export function StorageFeeOption({ id, orderId, cents, checked, disabled, onChange }: Props) {
  const { t } = useTranslation('inventory')
  const amount = useStorageFeeAmountLabel(orderId, cents)
  return (
    <Label htmlFor={id} className="flex min-h-11 items-center gap-2 sm:col-span-2" data-testid="storage-fee-option">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next === true)} />
      {t('tyreStorage.fee.option', { amount })}
    </Label>
  )
}
