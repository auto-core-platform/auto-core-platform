import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useUpdateLegalEntity, type LegalEntityRecord } from '@/api/site-admin'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-644: Austrian entities only; off by default. Saved as soon as it is switched. */
export function CoreValueTaxationCard({
  entity,
  onSaved,
}: {
  entity: LegalEntityRecord
  onSaved: (entity: LegalEntityRecord) => void
}) {
  const { t } = useTranslation('settings')
  const update = useUpdateLegalEntity()
  if (entity.country_iso !== 'AT') return null

  const save = async (atCoreValueTaxation: boolean) => {
    try {
      onSaved(await update.mutateAsync({ id: entity.id, atCoreValueTaxation }))
      toast.success(t('legalEntities.coreValue.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('legalEntities.coreValue.saveFailed')))
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-card p-4 shadow-sm">
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id="at-core-value-taxation"
          checked={entity.at_core_value_taxation}
          disabled={update.isPending}
          onCheckedChange={(checked) => void save(checked === true)}
        />
        <Label htmlFor="at-core-value-taxation" className="flex min-h-11 items-center">
          {t('legalEntities.coreValue.enabled')}
        </Label>
      </div>
      <InfoHint label={t('legalEntities.coreValue.infoLabel')}>{t('legalEntities.coreValue.info')}</InfoHint>
    </div>
  )
}
