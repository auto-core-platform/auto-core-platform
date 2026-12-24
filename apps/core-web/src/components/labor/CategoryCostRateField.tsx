import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import { InfoHint } from '@/components/ui/info-hint'

import { CategoryRateInput } from './CategoryRateInput'
import { canSeeCostRates } from './cost-rate'

/** Default internal cost rate of a labor category; nothing without the right to see costs. */
export function CategoryCostRateField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('settings')
  const access = useAccess()
  if (!canSeeCostRates(access)) return null
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <label htmlFor={id} className="text-sm font-medium">{t('labor.categories.addDialog.costRate')}</label>
        <InfoHint label={t('labor.categories.addDialog.costRateInfoAria')}>{t('labor.categories.addDialog.costRateInfo')}</InfoHint>
      </div>
      <CategoryRateInput id={id} invalidText={t('labor.categories.invalidCostRate')} className="max-sm:h-11" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}
