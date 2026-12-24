import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { components } from '@/api/generated/openapi'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { buildAccountingExportReadinessLink, type AccountingExportScope } from '@/pages/finance/accounting-export-links'
import { RoundingFieldLink } from './rounding-account-fields'
import { useExportReason } from './accounting-export-reason-label'
import { groupPreviewBlockers, type PreviewBlockerGroup } from './accounting-export-preview-blocker-groups'

type AccountingExportBlockerDto = components['schemas']['AccountingExportBlockerDto']

function getBlockerSettingsTab(code: string): string | null {
  switch (code) {
    case 'EXPORT_PERIOD_NOT_CLOSED':
      return 'finance'
    case 'ACCOUNTING_MAPPING_INCOMPLETE':
    case 'PURCHASE_EXPORT_TAX_KEY_MISSING':
    case 'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING':
    case 'TRADE_IN_ACCOUNT_MISSING':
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

/** For a preview shown outside the settings page. */
export type OutsideSettings = {
  /** Path of the settings page; unset keeps the links on the current page. */
  settingsPath?: string
  /** Page with the profile form. */
  profilePath?: string
  /** Lets a dialog close itself when a readiness link is used. */
  onShowInReadiness?: () => void
}

/** Preview blockers, one box per reason with the document count and the filtered readiness list. */
export function ExportPreviewBlockers({
  blockers,
  scope,
  hideProfile,
  ...elsewhere
}: {
  blockers: AccountingExportBlockerDto[]
  scope: AccountingExportScope
  hideProfile: boolean | undefined
} & OutsideSettings) {
  return (
    <ul className="space-y-2">
      {groupPreviewBlockers(blockers).map((group) => (
        <BlockerGroupItem key={group.code} group={group} scope={scope} hideProfile={hideProfile} {...elsewhere} />
      ))}
    </ul>
  )
}

function BlockerGroupItem({
  group,
  scope,
  hideProfile,
  settingsPath = '',
  profilePath,
  onShowInReadiness,
}: {
  group: PreviewBlockerGroup
  scope: AccountingExportScope
  hideProfile: boolean | undefined
} & OutsideSettings) {
  const { t } = useTranslation('settings')
  const settingsTab = getBlockerSettingsTab(group.code)
  const { reason, label } = useExportReason(group.code)
  return (
    <li className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">
      {label && group.documentCount > 0 ? (
        <p className="font-medium">
          {t('accountingExport.preview.reasonCount', { reason: label, count: group.documentCount })}
        </p>
      ) : null}
      <p>{getErrorMessage({ data: group.blocker })}</p>
      {group.documentNumbers.length > 0 ? (
        <p className="mt-1 break-words font-mono text-xs">{group.documentNumbers.join(', ')}</p>
      ) : null}
      <div className="flex flex-wrap gap-x-4">
        <RoundingFieldLink code={group.code} hidden={hideProfile} profilePath={profilePath} />
        {reason && group.documentCount > 0 ? (
          <Button variant="link" asChild className="min-h-11 px-0 text-destructive">
            <Link to={buildAccountingExportReadinessLink(scope, reason)} onClick={onShowInReadiness}>
              {t('accountingExport.leftOut.showInReadiness')}
            </Link>
          </Button>
        ) : null}
        {settingsTab ? (
          <Button variant="link" asChild className="min-h-11 px-0 text-destructive">
            <Link to={`${settingsPath}?tab=${settingsTab}`}>{getBlockerSettingsLabel(settingsTab, t)}</Link>
          </Button>
        ) : null}
      </div>
    </li>
  )
}
