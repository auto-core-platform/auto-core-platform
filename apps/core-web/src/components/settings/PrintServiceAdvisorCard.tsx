import { useTranslation } from 'react-i18next'

import type { LegalEntityRecord } from '@/api/site-admin'
import { LegalEntitySwitchCard } from './LegalEntitySwitchCard'

/** AUT-4906: name of the service advisor on job card and estimate; off by default. */
export function PrintServiceAdvisorCard({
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
      inputId="print-service-advisor"
      checked={entity.print_service_advisor}
      change={(printServiceAdvisor) => ({ printServiceAdvisor })}
      texts={{
        label: t('legalEntities.printServiceAdvisor.enabled'),
        infoLabel: t('legalEntities.printServiceAdvisor.infoLabel'),
        info: t('legalEntities.printServiceAdvisor.info'),
        saved: t('legalEntities.printServiceAdvisor.saved'),
        saveFailed: t('legalEntities.printServiceAdvisor.saveFailed'),
      }}
      onSaved={onSaved}
    />
  )
}
