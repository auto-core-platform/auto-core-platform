import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import { StatusBadge } from '@/components/status/StatusBadge'
import { getAccountingProfileEditPath, getLegalEntityPath } from '../legal-entity-sections'
import { ReadinessBadge } from '../readiness-badge'
import { lacksInvoiceAccounting } from './invoice-accounting-readiness'
import { formatMissingField } from './missing-field-labels'

export type AccountingProfileState = { profile?: AccountingProfileRecord; isError: boolean }

function FixLink({ to, label, title }: { to: string; label: string; title?: string }) {
  return (
    <Link
      to={to}
      title={title}
      aria-label={label}
      className="inline-flex min-h-11 items-center underline underline-offset-2"
      onClick={(event) => event.stopPropagation()}
    >
      <StatusBadge status="READINESS_INCOMPLETE" label={label} />
    </Link>
  )
}

/** "Bereit" means the entity can issue an invoice; otherwise each missing part links to where it is fixed. */
export function LegalEntityReadinessCell({
  entity,
  accounting,
}: {
  entity: LegalEntityRecord
  accounting: AccountingProfileState
}) {
  const { t } = useTranslation('settings')
  const { is_ready: hasInvoiceData, missing_fields: missing } = entity.seller_readiness
  const { profile, isError } = accounting
  const lacksAccounting = profile ? lacksInvoiceAccounting(profile) : false

  if (hasInvoiceData && profile && !lacksAccounting) {
    return <ReadinessBadge isReady readyLabel={t('legalEntities.table.readyBadge')} incompleteLabel="" />
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-x-3">
      {hasInvoiceData ? null : (
        <FixLink
          to={getLegalEntityPath(entity.id, 'invoice-data')}
          label={t('legalEntities.table.invoiceDataMissing')}
          title={missing.map((field) => formatMissingField(field, entity.country_iso, t)).join(', ')}
        />
      )}
      {lacksAccounting ? (
        <FixLink to={getAccountingProfileEditPath(entity.id)} label={t('legalEntities.table.accountingMissing')} />
      ) : null}
      {hasInvoiceData && !profile ? (
        <span className="text-sm text-muted-foreground">
          {t(isError ? 'legalEntities.table.accountingUnknown' : 'legalEntities.table.accountingChecking')}
        </span>
      ) : null}
    </span>
  )
}
