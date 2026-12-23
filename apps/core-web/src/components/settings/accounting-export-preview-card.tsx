import type { TFunction } from 'i18next'
import { FileSpreadsheet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AccountingExportPreviewResponseDto } from '@/api/useAccountingExports'
import type { components } from '@/api/generated/openapi'
import { AssumedTaxRateNotice } from '@/components/settings/accounting-export-assumed-tax-rate-notice'
import { LeftOutNotice } from '@/components/settings/accounting-export-left-out'
import { SettingsSubsectionIntro } from '@/components/settings/SettingsSectionHeading'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime, formatIsoDateOnly, formatNumber, formatPercent } from '@/lib/format'
import type { AccountingExportScope } from '@/pages/finance/accounting-export-links'

export function truncateHash(value: string, visible = 10): string {
  if (value.length <= visible * 2 + 3) return value
  return `${value.slice(0, visible)}…${value.slice(-visible)}`
}

type AccountingExportBlockerDto =
  components['schemas']['AccountingExportBlockerDto']

function getBlockerSettingsTab(blocker: AccountingExportBlockerDto): string | null {
  switch (blocker.code) {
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

export function exportTargetLabel(
  profileCode: string | null | undefined,
  t: TFunction<'settings'>,
): string {
  switch (profileCode) {
    case 'ACP-RZL-AT-EUR-1':
      return t('accountingExport.overlap.systems.rzl')
    case 'ACP-BMD-AT-EUR-1':
      return t('accountingExport.overlap.systems.bmd')
    case 'ACP-DATEV-DE-EUR-1':
      return t('accountingExport.overlap.systems.datev')
    default:
      return t('accountingExport.overlap.systems.unknown')
  }
}

/** Preview of an export run: blockers, left-out documents, account totals and the overlap acknowledgement. */
export function AccountingExportPreviewCard({
  preview,
  scope,
  exportSystem,
  acknowledgeOverlap,
  onAcknowledgeOverlapChange,
  onOpenSettingsTab,
  onShowInReadiness,
}: {
  preview: AccountingExportPreviewResponseDto
  scope: AccountingExportScope
  exportSystem: string
  acknowledgeOverlap: boolean
  onAcknowledgeOverlapChange: (value: boolean) => void
  onOpenSettingsTab: (tab: string) => void
  onShowInReadiness?: () => void
}) {
  const { t } = useTranslation(['settings', 'common'])

  return (
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <FileSpreadsheet className="h-5 w-5 text-muted-foreground" />
        <SettingsSubsectionIntro
          title={t('accountingExport.preview.title')}
          description={t('accountingExport.preview.summary', {
            version: preview.profileVersion,
            documents: formatNumber(preview.documentCount),
            rows: formatNumber(preview.rowCount),
          })}
          descriptionClassName="text-sm text-muted-foreground"
        />
        <StatusBadge status={preview.canGenerate ? 'ACTIVE' : 'INACTIVE'} />
      </div>

      {preview.blockers.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <p className="text-sm font-medium text-foreground">{t('accountingExport.preview.blockers')}</p>
            <InfoHint label={t('accountingExport.preview.blockersInfoAria')}>
                {t('accountingExport.preview.blockersNote')}
              </InfoHint>
          </div>
          <ul className="space-y-2">
            {preview.blockers.map((blocker, index) => {
              const settingsTab = getBlockerSettingsTab(blocker)
              return (
                <li
                  key={`${blocker.code}-${blocker.documentId ?? 'period'}-${index}`}
                  className="rounded-md border border-destructive bg-muted/40 p-3 text-sm text-destructive"
                >
                  <p>{getErrorMessage({ data: blocker })}</p>
                  {blocker.documentNumber ? (
                    <p className="mt-1 font-mono text-xs">{blocker.documentNumber}</p>
                  ) : null}
                  {settingsTab ? (
                    <Button
                      type="button"
                      variant="link"
                      className="mt-1 h-auto px-0 text-destructive"
                      onClick={() => onOpenSettingsTab(settingsTab)}
                    >
                      {getBlockerSettingsLabel(settingsTab, t)}
                    </Button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      <AssumedTaxRateNotice billNumbers={preview.assumedTaxRateBillNumbers} />

      <LeftOutNotice
        count={preview.leftOut.documentCount}
        gross={preview.leftOut.grossTotal}
        documents={preview.leftOut.documents}
        filename={`left-out-documents_${preview.dateFrom}_${preview.dateTo}.csv`}
        scope={scope}
        onShowInReadiness={onShowInReadiness}
      />

      {preview.documentCount === 0 && preview.blockers.length === 0 && preview.leftOut.documentCount === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('accountingExport.preview.emptyPeriod')}
        </p>
      ) : null}

      {preview.totals.length > 0 ? (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('accountingExport.preview.columns.account')}</TableHead>
                <TableHead>{t('accountingExport.preview.columns.taxRate')}</TableHead>
                <TableHead>{t('accountingExport.preview.columns.net')}</TableHead>
                <TableHead>{t('accountingExport.preview.columns.tax')}</TableHead>
                <TableHead>{t('accountingExport.preview.columns.gross')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.totals.map((bucket) => (
                <TableRow key={`${bucket.account}-${bucket.taxRate}`}>
                  <TableCell className="font-mono text-sm">{bucket.account}</TableCell>
                  <TableCell>{formatPercent(Number(bucket.taxRate))}</TableCell>
                  <TableCell>{formatCurrency(bucket.net)}</TableCell>
                  <TableCell>{formatCurrency(bucket.tax)}</TableCell>
                  <TableCell>{formatCurrency(bucket.gross)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      {preview.overlaps.length > 0 ? (
        <div className="rounded-md border border-warning bg-muted/40 p-4 text-sm text-foreground">
          <div className="flex items-center gap-1.5">
            <p className="font-medium">{t('accountingExport.overlap.title')}</p>
            <InfoHint label={t('accountingExport.overlap.infoAria')}>
              {t('accountingExport.overlap.warning', { system: exportSystem })}
            </InfoHint>
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {preview.overlaps.map((overlap) => (
              <li key={overlap.id}>
                {t('accountingExport.overlap.item', {
                  from: formatIsoDateOnly(overlap.dateFrom),
                  to: formatIsoDateOnly(overlap.dateTo),
                  documents: formatNumber(overlap.documentCount),
                  createdAt: formatDateTime(overlap.createdAt),
                })}{' '}
                ·{' '}
                <span className="font-mono text-xs">{truncateHash(overlap.fileSha256)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-start gap-2">
            <Checkbox
              id="export-overlap-ack"
              checked={acknowledgeOverlap}
              onCheckedChange={(checked) => onAcknowledgeOverlapChange(checked === true)}
            />
            <Label htmlFor="export-overlap-ack" className="font-normal leading-snug">
              {t('accountingExport.overlap.acknowledge')}
            </Label>
          </div>
        </div>
      ) : null}
    </div>
  )
}
