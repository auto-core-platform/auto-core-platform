import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useLegalEntities } from '@/api/site-admin'
import { setLegalEntityChoice, useLegalEntityChoice } from '../legal-entity-choice'

/** Sentinel for "no explicit choice": the server uses the legal entity of the active site. */
const ACTIVE_SITE_VALUE = '__active-site__'

/** Legal entity of a new bill (AUT-2882). Shown only when the tenant has several. */
export function PurchaseBillLegalEntityField() {
  const { t } = useTranslation('finance')
  const value = useLegalEntityChoice()
  const onChange = setLegalEntityChoice
  const { data: legalEntities = [] } = useLegalEntities()
  const active = legalEntities.filter((entity) => entity.is_active !== false)
  if (active.length < 2) return null
  return (
    <div className="space-y-2 max-w-md">
      <Label htmlFor="purchase-bill-legal-entity">{t('purchaseBills.form.legalEntity')}</Label>
      <Select value={value || ACTIVE_SITE_VALUE} onValueChange={(next) => onChange(next === ACTIVE_SITE_VALUE ? '' : next)}>
        <SelectTrigger id="purchase-bill-legal-entity" className="max-md:min-h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ACTIVE_SITE_VALUE}>{t('purchaseBills.form.legalEntityActiveSite')}</SelectItem>
          {active.map((entity) => (
            <SelectItem key={entity.id} value={entity.id}>
              {entity.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
