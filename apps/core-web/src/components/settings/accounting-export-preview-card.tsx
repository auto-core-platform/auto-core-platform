import { FileSpreadsheet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AccountingExportPreviewResponseDto } from '@/api/useAccountingExports'
import { AssumedTaxRateNotice } from '@/components/settings/accounting-export-assumed-tax-rate-notice'
import { CounterBookingsNotice } from '@/components/settings/accounting-export-counter-bookings-notice'
import { RewrittenNumbersNotice } from '@/components/settings/accounting-export-rewritten-numbers-notice'
import { LeftOutNotice } from '@/components/settings/accounting-export-left-out'
import { ExportPreviewBlockers, type OutsideSettings } from '@/components/settings/accounting-export-preview-blockers'
import { SettingsSubsectionIntro } from '@/components/settings/SettingsSectionHeading'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency, formatDateTime, formatIsoDateOnly, formatNumber, formatPercent } from '@/lib/format'
import type { AccountingExportScope } from '@/pages/finance/accounting-export-links'

export function truncateHash(value: string, visible = 10): string {
  if (value.length <= visible * 2 + 3) return value
  return `${value.slice(0, visible)}…${value.slice(-visible)}`
}

/** Preview of an export run: blockers, left-out documents, account totals and the overlap acknowledgement. */
export function AccountingExportPreviewCard({
  preview,
  scope,
  exportSystem,
  acknowledgeOverlap,
  onAcknowledgeOverlapChange,
  onShowInReadiness,
  hideProfile,
  profilePath,
  settingsPath,
}: {
  preview: AccountingExportPreviewResponseDto
  scope: AccountingExportScope
  exportSystem: string
  acknowledgeOverlap: boolean
  onAcknowledgeOverlapChange: (value: boolean) => void
  /** Roles without the profile form get no link to the rounding account. */
  hideProfile?: boolean
} & OutsideSettings) {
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
          <ExportPreviewBlockers
            blockers={preview.blockers}
            scope={scope}
            hideProfile={hideProfile}
            settingsPath={settingsPath}
            profilePath={profilePath}
            onShowInReadiness={onShowInReadiness}
          />
        </div>
      ) : null}

      <AssumedTaxRateNotice billNumbers={preview.assumedTaxRateBillNumbers} />

      <RewrittenNumbersNotice numbers={preview.rewrittenNumbers} />

      <CounterBookingsNotice numbers={preview.counterBookingsOnCurrentSettings} />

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
