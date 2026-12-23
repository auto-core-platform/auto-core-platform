import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { components } from '@/api/generated/openapi'
import type { AccountingExportBlockerCode } from '@/api/useAccountingExportReadiness'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { buildAccountingExportReadinessLink, type AccountingExportScope } from '@/pages/finance/accounting-export-links'
import { FILTERABLE_REASON_CODES } from '@/pages/finance/accounting-export-readiness-parts'
import { groupPreviewBlockers, type PreviewBlockerGroup } from './accounting-export-preview-blocker-groups'

type AccountingExportBlockerDto = components['schemas']['AccountingExportBlockerDto']

function getBlockerSettingsTab(code: string): string | null {
  switch (code) {
    case 'EXPORT_PERIOD_NOT_CLOSED':
      return 'finance'
    case 'ACCOUNTING_MAPPING_INCOMPLETE':
    case 'PURCHASE_EXPORT_TAX_KEY_MISSING':
    case 'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING':
    case 'EXPORT_PROFILE_NOT_READY':
    case 'EXPORT_PROFILE_DISABLED':
      return 'legal-entities'
    case 'EXPORT_SCOPE_INCOMPLETE':
      return 'sites'
    default:
      return null
  }
}

function getBlockerSettingsLabel(tab: string, t: TFunction<'settings'>): string {
  switch (tab) {
    case 'finance':
      return t('accountingExport.settingsLinks.finance')
    case 'legal-entities':
      return t('accountingExport.settingsLinks.legalEntities')
    case 'sites':
      return t('accountingExport.settingsLinks.sites')
    default:
      return t('accountingExport.settingsLinks.default')
  }
}

const readinessReason = (code: string): AccountingExportBlockerCode | undefined =>
  FILTERABLE_REASON_CODES.find((candidate) => candidate === code)

// The reason labels live in the finance bundle, which the settings route does not load by itself.
const REASON_LABEL_NAMESPACES = ['finance'] as const

/** Preview blockers, one box per reason with the document count and the filtered readiness list. */
export function ExportPreviewBlockers({
  blockers,
  scope,
}: {
  blockers: AccountingExportBlockerDto[]
  scope: AccountingExportScope
}) {
  const { status } = useLazyNamespaceBundleReady(REASON_LABEL_NAMESPACES)
  return (
    <ul className="space-y-2">
      {groupPreviewBlockers(blockers).map((group) => (
        <BlockerGroupItem key={group.code} group={group} scope={scope} labelsReady={status === 'ready'} />
      ))}
    </ul>
  )
}

function BlockerGroupItem({
  group,
  scope,
  labelsReady,
}: {
  group: PreviewBlockerGroup
  scope: AccountingExportScope
  labelsReady: boolean
}) {
  const { t } = useTranslation('settings')
  const { t: tFinance } = useTranslation('finance')
  const settingsTab = getBlockerSettingsTab(group.code)
  const reason = readinessReason(group.code)
  return (
    <li className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">
      {labelsReady && reason && group.documentCount > 0 ? (
        <p className="font-medium">
          {t('accountingExport.preview.reasonCount', {
            reason: tFinance(`accountingExportReadiness.blockers.${reason}`),
            count: group.documentCount,
          })}
        </p>
      ) : null}
      <p>{getErrorMessage({ data: group.blocker })}</p>
      {group.documentNumbers.length > 0 ? (
        <p className="mt-1 break-words font-mono text-xs">{group.documentNumbers.join(', ')}</p>
      ) : null}
      <div className="flex flex-wrap gap-x-4">
        {reason && group.documentCount > 0 ? (
          <Button variant="link" asChild className="min-h-11 px-0 text-destructive">
            <Link to={buildAccountingExportReadinessLink(scope, reason)}>
              {t('accountingExport.leftOut.showInReadiness')}
            </Link>
          </Button>
        ) : null}
        {settingsTab ? (
          <Button variant="link" asChild className="min-h-11 px-0 text-destructive">
            <Link to={`?tab=${settingsTab}`}>{getBlockerSettingsLabel(settingsTab, t)}</Link>
          </Button>
        ) : null}
      </div>
    </li>
  )
}
