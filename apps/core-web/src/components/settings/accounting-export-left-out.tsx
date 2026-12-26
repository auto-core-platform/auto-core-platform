import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { components } from '@/api/generated/openapi'
import { getErrorMessage } from '@/lib/error-utils'
import { buildAccountingExportReadinessLink, type AccountingExportScope } from '@/pages/finance/accounting-export-links'
import { formatCurrency, formatIsoDateOnly, formatNumber } from '@/lib/format'
import { groupByCode } from './accounting-export-preview-blocker-groups'
import { useExportReason } from './accounting-export-reason-label'

export type LeftOutDocument = components['schemas']['AccountingExportLeftOutDocumentDto']

function csvCell(value: string): string {
  return /[";\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Semicolon CSV with BOM and German amounts, headers and kinds in the UI language, so Excel in DE/AT opens it as is. */
export function buildLeftOutCsv(documents: LeftOutDocument[], t: TFunction<'settings'>): string {
  const lines = [
    [
      t('accountingExport.leftOut.csv.number'),
      t('accountingExport.leftOut.csv.date'),
      t('accountingExport.leftOut.csv.kind'),
      t('accountingExport.leftOut.csv.reason'),
      t('accountingExport.leftOut.csv.gross'),
    ].join(';'),
    ...documents.map((document) =>
      [
        document.number ?? '',
        formatIsoDateOnly(document.date),
        t(`accountingExport.leftOut.kind.${document.kind}`),
        getErrorMessage({ data: document }),
        document.grossTotal === null
          ? ''
          : formatNumber(document.grossTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }),
      ]
        .map(csvCell)
        .join(';'),
    ),
  ]
  return `\ufeff${lines.join('\r\n')}`
}

function leftOutCsvHref(documents: LeftOutDocument[], t: TFunction<'settings'>): string {
  return `data:text/csv;charset=utf-8,${encodeURIComponent(buildLeftOutCsv(documents, t))}`
}

/** One reason with its count, the filtered readiness list and the documents with their amounts. */
function LeftOutGroup({
  documents,
  scope,
  onShowInReadiness,
}: {
  documents: LeftOutDocument[]
  scope?: AccountingExportScope
  onShowInReadiness?: () => void
}) {
  const { t } = useTranslation('settings')
  const { reason, label } = useExportReason(documents[0].code)
  return (
    <li className="rounded-md border p-3 text-sm">
      {label ? (
        <p className="font-medium">
          {t('accountingExport.preview.reasonCount', { reason: label, count: documents.length })}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">{getErrorMessage({ data: documents[0] })}</p>
      <ul className="mt-2 space-y-1">
        {documents.map((document) => (
          <li key={`${document.id}:${document.date}`} className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span>
              <span className="font-mono text-xs">{document.number ?? t('accountingExport.leftOut.noNumber')}</span>
              <span className="text-xs text-muted-foreground"> · {formatIsoDateOnly(document.date)}</span>
            </span>
            <span className="tabular-nums">{formatCurrency(document.grossTotal)}</span>
          </li>
        ))}
      </ul>
      {scope && reason ? (
        <Link
          to={buildAccountingExportReadinessLink(scope, reason)}
          onClick={onShowInReadiness}
          className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-2"
        >
          {t('accountingExport.leftOut.showInReadiness')}
        </Link>
      ) : null}
    </li>
  )
}

/** The documents the profile cannot book, grouped by reason, with a CSV download for the manual booking. */
export function LeftOutList({
  documents,
  filename,
  scope,
  onShowInReadiness,
}: {
  documents: LeftOutDocument[]
  filename: string
  /** Set in the preview: each reason then links to the readiness list. */
  scope?: AccountingExportScope
  /** Lets a dialog close itself when a readiness link is used. */
  onShowInReadiness?: () => void
}) {
  const { t } = useTranslation('settings')
  if (documents.length === 0) return null
  return (
    <div className="space-y-2">
      <ul className="space-y-2" data-testid="accounting-export-left-out-list">
        {groupByCode(documents).map(([code, group]) => (
          <LeftOutGroup key={code} documents={group} scope={scope} onShowInReadiness={onShowInReadiness} />
        ))}
      </ul>
      <a
        href={leftOutCsvHref(documents, t)}
        download={filename}
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline underline-offset-2"
      >
        <Download className="h-4 w-4" />
        {t('accountingExport.leftOut.download')}
      </a>
    </div>
  )
}

/** Preview block: how many documents are missing from the file, their sum, and which. */
export function LeftOutNotice({
  count,
  gross,
  documents,
  filename,
  scope,
  onShowInReadiness,
}: {
  count: number
  gross: string
  documents: LeftOutDocument[]
  filename: string
  scope: AccountingExportScope
  onShowInReadiness?: () => void
}) {
  const { t } = useTranslation('settings')
  if (count === 0) return null
  return (
    <div
      className="space-y-2 rounded-md border border-warning bg-muted/40 p-3 text-foreground"
      role="status"
      data-testid="accounting-export-left-out-notice"
    >
      <p className="text-sm font-medium">
        {t('accountingExport.leftOut.summary', { count, amount: formatCurrency(gross) })}
      </p>
      <LeftOutList documents={documents} filename={filename} scope={scope} onShowInReadiness={onShowInReadiness} />
    </div>
  )
}

/** Run detail: count, amount and numbers of the documents that are not in the file. */
export function LeftOutRunDetail({
  count,
  gross,
  documents,
  filename,
}: {
  count: number
  gross: string
  documents: LeftOutDocument[]
  filename: string
}) {
  const { t } = useTranslation('settings')
  if (count === 0) return null
  return (
    <div className="space-y-2">
      <p className="font-medium">
        {t('accountingExport.leftOut.historySummary', { count, amount: formatCurrency(gross) })}
      </p>
      <LeftOutList documents={documents} filename={filename} />
    </div>
  )
}

/** Toast text after a run; names how many documents are not in the file. */
export function generatedToastDescription(
  t: TFunction<'settings'>,
  run: { documentCount: number; leftOutCount: number },
  hash: string,
): string {
  return run.leftOutCount > 0
    ? t('accountingExport.toast.generatedLeftOutDescription', {
        documents: run.documentCount,
        leftOut: run.leftOutCount,
        hash,
      })
    : t('accountingExport.toast.generatedDescription', { documents: run.documentCount, hash })
}
