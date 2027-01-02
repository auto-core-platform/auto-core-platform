import type { LegalEntityRecord } from '@/api/site-admin'
import { DocumentBrandingSettings } from '@/components/settings/document-branding/DocumentBrandingSettings'
import { OutdatedFooterNotice } from '@/components/settings/document-branding/OutdatedFooterNotice'
import { CoreValueTaxationCard } from '../CoreValueTaxationCard'
import { FreightInCostCard } from '../FreightInCostCard'
import { PrintServiceAdvisorCard } from '../PrintServiceAdvisorCard'
import { ShopSuppliesCard } from '../ShopSuppliesCard'
import { StandardFeesCard } from '../StandardFeesCard'
import { LoanerTermsCard } from '../LoanerTermsCard'
import { RepairOrderSettingsCard } from '../RepairOrderSettingsCard'
import { LegalEntityAccountingSummary } from '../LegalEntityAccountingSummary'
import { LegalEntitySectionNav } from '../LegalEntitySectionNav'
import type { LegalEntitySection } from '../legal-entity-sections'
import { LegalEntitySellerForm } from './seller-form'

/** Form sections stay mounted while hidden so a pending autosave survives a section switch. */
export function LegalEntityDetail({
  entity,
  section,
  onSaved,
}: {
  entity: LegalEntityRecord
  section: LegalEntitySection
  onSaved: (entity: LegalEntityRecord) => void
}) {
  return (
    <div className="space-y-4">
      <LegalEntitySectionNav entityId={entity.id} section={section} />
      <div hidden={section !== 'invoice-data'}>
        <div className="space-y-4">
          <OutdatedFooterNotice entity={entity} />
          <LegalEntitySellerForm entity={entity} onSaved={onSaved} />
          <CoreValueTaxationCard entity={entity} onSaved={onSaved} />
          <FreightInCostCard entity={entity} onSaved={onSaved} />
          <PrintServiceAdvisorCard entity={entity} onSaved={onSaved} />
        </div>
      </div>
      <div hidden={section !== 'shop-supplies'}>
        <ShopSuppliesCard entity={entity} onSaved={onSaved} active={section === 'shop-supplies'} />
      </div>
      {section === 'standard-fees' ? <StandardFeesCard entity={entity} /> : null}
      {section === 'accounting' ? <LegalEntityAccountingSummary entity={entity} /> : null}
      {section === 'loaner-terms' ? <LoanerTermsCard entity={entity} /> : null}
      {section === 'repair-order' ? <RepairOrderSettingsCard entity={entity} onSaved={onSaved} /> : null}
      <div hidden={section !== 'branding'}>
        <DocumentBrandingSettings entity={entity} />
      </div>
    </div>
  )
}
