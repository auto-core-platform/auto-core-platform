import { useTranslation } from 'react-i18next'

import type { LegalEntityRecord } from '@/api/site-admin'
import { LegalEntitySwitchCard } from './LegalEntitySwitchCard'

/** AUT-3275: freight and packaging in the cost price; on by default. */
export function FreightInCostCard({
  entity,
  onSaved,
}: {
  entity: LegalEntityRecord
  onSaved: (entity: LegalEntityRecord) => void
}) {
  const { t } = useTranslation('settings')

  return (
    <LegalEntitySwitchCard
      entityId={entity.id}
      inputId="freight-in-inventory-cost"
      checked={entity.freight_in_inventory_cost}
      change={(freightInInventoryCost) => ({ freightInInventoryCost })}
      texts={{
        label: t('legalEntities.freightInCost.enabled'),
        infoLabel: t('legalEntities.freightInCost.infoLabel'),
        info: t('legalEntities.freightInCost.info'),
        saved: t('legalEntities.freightInCost.saved'),
        saveFailed: t('legalEntities.freightInCost.saveFailed'),
      }}
      onSaved={onSaved}
    />
  )
}
