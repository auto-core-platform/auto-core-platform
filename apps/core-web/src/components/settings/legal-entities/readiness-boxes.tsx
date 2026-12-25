import { useTranslation } from 'react-i18next'
import type { SourceCategoryDefinition } from '@/api/site-admin'
import { ReadinessBadge, ReadyMark } from '../readiness-badge'
import { PROFILE_MAPPINGS_ANCHOR } from './accounting-profile-state'
import {
  formatMissingField,
  formatProfileMissingField,
  formatProfileMissingFields,
} from './missing-field-labels'

export function ProfileReadinessBox({
  readiness,
  unmappedCategories,
}: {
  readiness: { is_ready: boolean; missing_fields: string[] }
  unmappedCategories: readonly SourceCategoryDefinition[]
}) {
  const { t } = useTranslation('settings')
  if (readiness.is_ready) return null
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <ReadinessBadge
          isReady={false}
          incompleteLabel={t('legalEntities.table.incompleteBadge', { count: readiness.missing_fields.length })}
          missingList={readiness.missing_fields.map((field) => formatProfileMissingField(field, t)).join(', ')}
        />
      </div>
      <p className="mt-2 break-words text-sm text-muted-foreground">
        {t('legalEntities.missingPrefix', {
          fields: formatProfileMissingFields(readiness.missing_fields, unmappedCategories, t),
        })}{' '}
        {unmappedCategories.length > 0 ? (
          <a className="inline-flex min-h-11 items-center text-primary underline" href={`#${PROFILE_MAPPINGS_ANCHOR}`}>
            {t('legalEntities.profile.mappings.open')}
          </a>
        ) : null}
      </p>
    </>
  )
}

export function SellerReadinessBox({
  readiness,
  countryIso,
}: {
  readiness: { is_ready: boolean; missing_fields: string[] }
  countryIso: 'AT' | 'DE'
}) {
  const { t } = useTranslation('settings')
  const row = 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1'
  if (readiness.is_ready) {
    return (
      <div className={row}>
        <ReadyMark label={t('legalEntities.seller.ready')} />
      </div>
    )
  }
  const missing = readiness.missing_fields.map((field) => formatMissingField(field, countryIso, t)).join(', ')
  return (
    <>
      <div className={row}>
        <ReadinessBadge
          isReady={false}
          incompleteLabel={t('legalEntities.table.incompleteBadge', { count: readiness.missing_fields.length })}
          missingList={missing}
        />
      </div>
      <p className="mt-2 break-words text-sm text-muted-foreground">{t('legalEntities.missingPrefix', { fields: missing })}</p>
    </>
  )
}
