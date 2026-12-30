import { useTranslation } from 'react-i18next'
import type { LoanerReturnCostPreview } from '@/api/loaner-vehicles'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatCurrency, formatNumber } from '@/lib/format'
import { LoanerChargeRows } from './LoanerChargeRows'
import { proposeLoanerFuel } from './loaner-charges'
import type { LoanerChargeDrafts } from './use-loaner-charge-drafts'

function FuelRow({
  preview,
  fuelIn,
  charges,
}: {
  preview: LoanerReturnCostPreview
  fuelIn: string
  charges: LoanerChargeDrafts
}) {
  const { t } = useTranslation('workshop')
  const fuel = proposeLoanerFuel(preview, fuelIn)
  if (fuel.state === 'none') return null
  if (fuel.state !== 'ok') {
    return (
      <p role='status' className='text-sm text-destructive' data-testid='loaner-fuel-missing'>
        {t(`loaner.charges.fuel.${fuel.state}`)}
      </p>
    )
  }
  const calculation = t(fuel.flatFeeCents ? 'loaner.charges.fuel.calculationFlat' : 'loaner.charges.fuel.calculation', {
    liters: formatNumber(fuel.liters, { maximumFractionDigits: 2 }),
    price: formatCurrency(fuel.priceCents / 100),
    flat: formatCurrency(fuel.flatFeeCents / 100),
  })
  return (
    <div className='flex min-h-11 items-center gap-3 rounded-md border border-border p-2' data-testid='loaner-fuel-row'>
      <Checkbox
        id='loaner-charge-fuel'
        checked={!charges.skipFuel}
        onCheckedChange={(checked) => charges.setSkipFuel(checked !== true)}
      />
      <Label htmlFor='loaner-charge-fuel' className='min-w-0 flex-1'>
        <span className='block'>{t('loaner.charges.kinds.FUEL')}</span>
        <span className='block text-xs font-normal text-muted-foreground'>{calculation}</span>
      </Label>
      <span className='text-sm font-medium tabular-nums'>{formatCurrency(fuel.amountCents / 100)}</span>
    </div>
  )
}

/** The further cost lines of a return: missing fuel, proposed, and whatever is added by hand. */
export function LoanerReturnChargesSection({
  preview,
  fuelIn,
  charges,
}: {
  preview: LoanerReturnCostPreview
  fuelIn: string
  charges: LoanerChargeDrafts
}) {
  const { t } = useTranslation('workshop')
  return (
    <section className='space-y-2' aria-label={t('loaner.charges.title')}>
      <h3 className='text-sm font-semibold'>{t('loaner.charges.title')}</h3>
      <FuelRow preview={preview} fuelIn={fuelIn} charges={charges} />
      <LoanerChargeRows charges={charges} />
    </section>
  )
}
