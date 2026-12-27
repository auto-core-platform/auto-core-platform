import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateLegalEntity, type LegalEntityRecord } from '@/api/site-admin'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-3275: on by default. Saved as soon as it is switched. */
export function FreightInCostCard({
  entity,
  onSaved,
}: {
  entity: LegalEntityRecord
  onSaved: (entity: LegalEntityRecord) => void
}) {
  const { t } = useTranslation('settings')
  const update = useUpdateLegalEntity()

  const save = async (freightInInventoryCost: boolean) => {
    try {
      onSaved(await update.mutateAsync({ id: entity.id, freightInInventoryCost }))
      toast.success(t('legalEntities.freightInCost.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('legalEntities.freightInCost.saveFailed')))
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-card p-4 shadow-sm">
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id="freight-in-inventory-cost"
          checked={entity.freight_in_inventory_cost}
          disabled={update.isPending}
          onCheckedChange={(checked) => void save(checked === true)}
        />
        <Label htmlFor="freight-in-inventory-cost" className="flex min-h-11 items-center">
          {t('legalEntities.freightInCost.enabled')}
        </Label>
      </div>
      <InfoHint label={t('legalEntities.freightInCost.infoLabel')}>{t('legalEntities.freightInCost.info')}</InfoHint>
    </div>
  )
}
