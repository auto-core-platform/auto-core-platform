import { useTranslation } from 'react-i18next'
import { CapabilityGate } from '@/components/CapabilityGate'
import { isHuAuDue } from '@/lib/i18n/inspection-wording'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { vehiclePickerl, type PickerlDue, type VehiclePickerl } from '@/features/vehicle-stock/pickerl-month'

function PickerlValue({ pickerl }: { pickerl: VehiclePickerl }) {
  const { t } = useTranslation('vehicleStock')
  switch (pickerl.state) {
    case 'valid': return <>{pickerl.month}</>
    case 'expired': return <span className="text-destructive">{t('pickerl.expiredValue', { month: pickerl.month })}</span>
    default: return <>{t('pickerl.unknown')}</>
  }
}

/** Key figure on the stock detail; absent where §57a does not apply. */
export function PickerlFigure({ due }: { due: PickerlDue | undefined }) {
  const { t } = useTranslation('vehicleStock')
  if (!due || isHuAuDue(due)) return null
  return (
    <CapabilityGate capability="pickerl57a">
      <div data-testid="stock-figure-pickerl" className="min-w-0">
        <div className="text-xs text-muted-foreground">{t('pickerl.until')}</div>
        <div className="font-medium break-words">
          <PickerlValue pickerl={vehiclePickerl(due)} />
        </div>
      </div>
    </CapabilityGate>
  )
}

function SaleHint({ pickerl }: { pickerl: VehiclePickerl }) {
  const { t } = useTranslation('vehicleStock')
  if (pickerl.state === 'expired') {
    return (
      <Alert variant="destructive" data-testid="sale-pickerl">
        <AlertDescription>{t('pickerl.saleExpired', { month: pickerl.month })}</AlertDescription>
      </Alert>
    )
  }
  return (
    <p className="text-sm text-muted-foreground" data-testid="sale-pickerl">
      {t('pickerl.until')}: <PickerlValue pickerl={pickerl} />
    </p>
  )
}

/** On the sale: a hint only, an expired sticker never blocks the sale. */
export function VehicleSalePickerlNotice({ due }: { due: PickerlDue | undefined }) {
  if (!due || isHuAuDue(due)) return null
  return (
    <CapabilityGate capability="pickerl57a">
      <SaleHint pickerl={vehiclePickerl(due)} />
    </CapabilityGate>
  )
}
