import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAccountingProfile, type LegalEntityRecord } from '@/api/site-admin'
import { Button } from '@/components/ui/button'

import { SettingsSubsectionHeading } from './SettingsSectionHeading'
import { SettingsTabLoadingState } from './settings-tab-shared'
import { ReadinessBadge } from './readiness-badge'
import { getAccountingProfileEditPath } from './legal-entity-sections'

/** Read-only status of the accounting profile; editing happens in Finance → Accounting export. */
export function LegalEntityAccountingSummary({ entity }: { entity: LegalEntityRecord }) {
  const { t } = useTranslation('settings')
  const { data: profile, isLoading, isError } = useAccountingProfile(entity.id)

  if (isLoading) {
    return <SettingsTabLoadingState className="min-h-[120px] rounded-lg border bg-card p-6 shadow-sm" />
  }

  const isReady = profile?.mapping_readiness.is_ready === true

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-4 shadow-sm sm:p-6"
      aria-labelledby="legal-entity-accounting-heading"
    >
      <SettingsSubsectionHeading id="legal-entity-accounting-heading" title={t('legalEntities.profile.title')} />
      <div className="flex items-center gap-3" role="status">
        {!isReady && !isError ? (
          <ReadinessBadge
            isReady={false}
            incompleteLabel={t('legalEntities.table.incompleteBadge', {
              count: profile?.mapping_readiness.missing_fields.length ?? 0,
            })}
          />
        ) : null}
        <span className="text-sm font-medium">
          {isError
            ? t('legalEntities.detail.accounting.loadFailed')
            : isReady
              ? t('legalEntities.profile.ready')
              : t('legalEntities.profile.incomplete')}
        </span>
      </div>
      <Button asChild variant="outline" className="min-h-11">
        <Link to={getAccountingProfileEditPath(entity.id)}>{t('legalEntities.detail.accounting.open')}</Link>
      </Button>
    </section>
  )
}
