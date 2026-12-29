import { useTranslation } from 'react-i18next'
import type { components } from '@/api/generated/openapi'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

export type LoanerDamageCostBearer = components['schemas']['LoanerDamageOrderDto']['costBearer']

const BEARERS: LoanerDamageCostBearer[] = ['CUSTOMER', 'INSURANCE', 'COMPANY']

/** Required choice of who pays the damage order. */
export function LoanerCostBearerField({
  value,
  onChange,
}: {
  value: LoanerDamageCostBearer | null
  onChange: (value: LoanerDamageCostBearer | null) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-1'>
      <p id='loaner-cost-bearer-label' className='text-sm font-medium'>
        {t('loaner.damage.costBearer')}
      </p>
      <ToggleGroup
        type='single'
        variant='outline'
        value={value ?? ''}
        aria-labelledby='loaner-cost-bearer-label'
        aria-required
        className='flex-wrap justify-start'
        onValueChange={(next) => onChange((next || null) as LoanerDamageCostBearer | null)}
      >
        {BEARERS.map((bearer) => (
          <ToggleGroupItem key={bearer} value={bearer} className='min-h-11'>
            {t(`loaner.damage.bearer.${bearer}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}
