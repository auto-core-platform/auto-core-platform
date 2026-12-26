import * as React from 'react'
import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AccountingExportDetailDto } from '@/api/useAccountingExports'
import { Button } from '@/components/ui/button'
import { formatCurrency, formatDateTime, formatIsoDateOnly, formatNumber } from '@/lib/format'
import { ChangesDetail } from './accounting-export-changes'
import { LeftOutRunDetail } from './accounting-export-left-out'
import { exportTargetLabel } from './accounting-export-target-label'
import { ExportRunWithdraw, WithdrawnNotice } from './accounting-export-withdraw'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <p>
      <span className="text-muted-foreground">{label}</span> {children}
    </p>
  )
}

/** The documents in the file: kind, number, date and gross amount. */
function RunDocuments({ documents }: { documents: AccountingExportDetailDto['documents'] }) {
  const { t } = useTranslation('settings')
  if (documents.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="font-medium">{t('accountingExport.detail.documents')}</p>
      <ul className="divide-y rounded-md border" data-testid="accounting-export-run-documents">
        {documents.map((document) => (
          <li key={`${document.id}:${document.date}`} className="flex flex-wrap items-baseline justify-between gap-x-3 p-2">
            <span className="min-w-0 break-all">
              {document.number ?? t('accountingExport.leftOut.noNumber')}
            </span>
            <span className="ml-auto tabular-nums">
              {document.grossTotal === null ? '—' : formatCurrency(document.grossTotal)}
            </span>
            <span className="w-full text-xs text-muted-foreground">
              {t(`accountingExport.leftOut.kind.${document.kind}`)} · {formatIsoDateOnly(document.date)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ExportRunDetail({
  run,
  isDownloading,
  onDownload,
}: {
  run: AccountingExportDetailDto
  isDownloading: boolean
  onDownload: (run: AccountingExportDetailDto) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="mt-6 space-y-4 text-sm">
      <WithdrawnNotice run={run} />
      <div className="grid gap-2">
        <Field label={t('accountingExport.detail.filename')}>
          <span className="break-all font-medium">{run.filename}</span>
        </Field>
        <Field label={t('accountingExport.detail.profile')}>
          {run.profileCode ? exportTargetLabel(run.profileCode, t) : '—'}
        </Field>
        <Field label={t('accountingExport.detail.period')}>
          {formatIsoDateOnly(run.dateFrom)} → {formatIsoDateOnly(run.dateTo)}
        </Field>
        <Field label={t('accountingExport.detail.documentsRows')}>
          {formatNumber(run.documentCount)} / {formatNumber(run.rowCount)}
        </Field>
        <Field label={t('accountingExport.detail.total')}>
          <span className="tabular-nums">{run.grossTotal === null ? '—' : formatCurrency(run.grossTotal)}</span>
        </Field>
        <Field label={t('accountingExport.detail.generatedBy')}>{run.createdByName ?? '—'}</Field>
        <Field label={t('accountingExport.detail.created')}>{formatDateTime(run.createdAt)}</Field>
        <Field label={t('accountingExport.detail.runId')}>
          <span className="break-all font-mono text-xs">{run.id}</span>
        </Field>
        <Field label={t('accountingExport.detail.sha256')}>
          <span className="break-all font-mono text-xs">{run.sha256}</span>
        </Field>
      </div>
      <ChangesDetail changes={run.changesSinceRun} />
      <Button type="button" className="min-h-11 w-full" disabled={isDownloading} onClick={() => onDownload(run)}>
        <Download className="mr-2 h-4 w-4" />
        {t('accountingExport.actions.downloadCsv')}
      </Button>
      <ExportRunWithdraw key={run.id} run={run} />
      <RunDocuments documents={run.documents} />
      <LeftOutRunDetail
        count={run.leftOutCount}
        gross={run.leftOutGross}
        documents={run.leftOutDocuments}
        filename={`left-out-documents_${run.dateFrom}_${run.dateTo}.csv`}
      />
    </div>
  )
}
