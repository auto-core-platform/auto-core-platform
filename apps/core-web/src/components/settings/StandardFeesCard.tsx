import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useStandardFees } from '@/api/standard-fees'
import { useAdminSites, type LegalEntityRecord } from '@/api/site-admin'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { formatCurrency } from '@/lib/utils'
import { SettingsSubsectionHeading } from './SettingsSectionHeading'
import { StandardFeeDialog } from './StandardFeeDialog'

/** Disposal and similar fees of one company, added to workshop orders. */
export function StandardFeesCard({ entity }: { entity: LegalEntityRecord }) {
  const { t } = useTranslation('settings')
  const fees = useStandardFees(entity.id)
  const allSites = useAdminSites(false)
  const sites = (allSites.data ?? []).filter((site) => site.legal_entity_id === entity.id)
  const mayEdit = can(useAccess(), 'legal_entity.update')
  // Saving replaces the site settings, so the form opens only once the sites are known.
  const canEdit = mayEdit && allSites.data !== undefined

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-4 shadow-sm sm:p-6"
      aria-labelledby="standard-fees-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SettingsSubsectionHeading id="standard-fees-heading" title={t('legalEntities.standardFees.title')} />
          <InfoHint label={t('legalEntities.standardFees.infoLabel')}>{t('legalEntities.standardFees.info')}</InfoHint>
        </div>
        {canEdit ? (
          <StandardFeeDialog
            entity={entity}
            sites={sites}
            fee={null}
            trigger={
              <Button type="button" className="min-h-11">
                {t('legalEntities.standardFees.add')}
              </Button>
            }
          />
        ) : null}
      </div>

      {mayEdit && allSites.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('legalEntities.standardFees.sitesLoadFailed')}
        </p>
      ) : null}

      {fees.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('legalEntities.standardFees.loadFailed')}
        </p>
      ) : fees.data?.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('legalEntities.standardFees.empty')}</p>
      ) : (
        <ul className="divide-y">
          {(fees.data ?? []).map((fee) => (
            <li key={fee.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{fee.name}</p>
                <p className="text-xs text-muted-foreground">
                  {[
                    formatCurrency(fee.netPrice),
                    `${fee.taxRate} %`,
                    t(`legalEntities.standardFees.bases.${fee.chargeBasis}`),
                  ].join(' · ')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {fee.isActive ? null : <Badge variant="secondary">{t('legalEntities.standardFees.hidden')}</Badge>}
                {canEdit ? (
                  <StandardFeeDialog
                    entity={entity}
                    sites={sites}
                    fee={fee}
                    trigger={
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11"
                        aria-label={t('legalEntities.standardFees.editAria', { name: fee.name })}
                      >
                        {t('legalEntities.standardFees.edit')}
                      </Button>
                    }
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
