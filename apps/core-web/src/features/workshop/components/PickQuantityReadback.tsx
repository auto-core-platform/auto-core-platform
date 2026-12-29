import { useTranslation } from 'react-i18next'
import { getPickQuantityReadings, parsePickQuantity } from '@/features/workshop/pick-units'
import { formatQuantityLocalized } from '@/lib/format/display'
import { useUnitLabel } from '@/lib/inventory-unit'

/**
 * How the field reads a text that could mean two things ("1.200" → "= 1.200 Stk."), shown before anything is booked.
 * Plain numbers get no line.
 */
export function PickQuantityReadback({ raw, unit }: { raw: string; unit?: string | null }) {
  const { t, i18n } = useTranslation('workshop')
  const unitLabel = useUnitLabel()
  const readings = getPickQuantityReadings(raw, i18n.language)
  const quantity = parsePickQuantity(raw, unit, i18n.language)
  const grouped = quantity !== null && quantity >= 1000 && /\D/.test(raw.trim())
  if (!readings && !grouped) return null
  return (
    <div data-testid='pick-quantity-readback' aria-live='polite' className='mt-1 text-right text-xs text-muted-foreground'>
      {readings
        ? t('pick.drawer.qtyReadbackAmbiguous', { grouped: String(readings.grouped), decimal: String(readings.decimal) })
        : `= ${formatQuantityLocalized(quantity, i18n.language)} ${unitLabel(unit)}`}
    </div>
  )
}
