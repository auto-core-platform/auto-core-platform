import { useTranslation } from 'react-i18next'

import type { LegalEntityRecord } from '@/api/site-admin'
import { LegalEntitySwitchCard } from './LegalEntitySwitchCard'

/** AUT-644: Austrian entities only; off by default. */
export function CoreValueTaxationCard({
  entity,
  onSaved,
}: {
  entity: LegalEntityRecord
  onSaved: (entity: LegalEntityRecord) => void
}) {
  const { t } = useTranslation('settings')
  if (entity.country_iso !== 'AT') return null

  return (
    <LegalEntitySwitchCard
      entityId={entity.id}
      inputId="at-core-value-taxation"
      checked={entity.at_core_value_taxation}
      change={(atCoreValueTaxation) => ({ atCoreValueTaxation })}
      texts={{
        label: t('legalEntities.coreValue.enabled'),
        infoLabel: t('legalEntities.coreValue.infoLabel'),
        info: t('legalEntities.coreValue.info'),
        saved: t('legalEntities.coreValue.saved'),
        saveFailed: t('legalEntities.coreValue.saveFailed'),
      }}
      onSaved={onSaved}
    />
  )
}
