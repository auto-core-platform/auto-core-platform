import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { AccountingExportReadinessDocument } from '@/api/useAccountingExportReadiness'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { useAccess } from '@/access/use-access'
import { createAccountingAllocationBackfillAction } from '@/features/actions/accounting-export-readiness-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { StatusBadge } from '@/components/status/StatusBadge'
import { csvDecimal } from '@/lib/csv'
import { formatCurrency, formatDateShort } from '@/lib/format'
import type { CreditorAccountVendor } from '@/features/actions/accounting-export-readiness-actions'
import type { BackfillTarget } from './accounting-allocation-backfill-dialog'
import { BlockerAction } from './accounting-export-creditor-account'
import { useWhatToDoTexts } from './accounting-export-readiness-actions'

/** Readiness documents carry no currency of their own; every amount is booked in euros. */
const GROSS_CURRENCY = 'EUR'

const formatDate = (value: string) => formatDateShort(value, { timeZone: 'UTC' })

/** Reads the access itself: as a column dependency it would rebuild the cells on every render and close "Was tun?". */
function BackfillButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  return (
    <RegistryActionButton
      className="my-1 min-h-11"
      size="sm"
      action={createAccountingAllocationBackfillAction(t)}
      record={{}}
      runContext={{ openBackfill: onClick }}
      access={access}
    />
  )
}

function exportedText(row: AccountingExportReadinessDocument, t: TFunction<'finance'>): string {
  return row.exportedAt
    ? t('accountingExportReadiness.exportStatus.exportedAt', { date: formatDateShort(row.exportedAt) })
    : t('accountingExportReadiness.exportStatus.NOT_EXPORTED')
}

/** A payment row repairs the lines of its invoice, not itself. */
export function backfillTargetOf(
  row: AccountingExportReadinessDocument,
  blocker: AccountingExportReadinessDocument['blockers'][number],
): BackfillTarget {
  return { id: blocker.lines?.[0]?.invoiceId ?? row.id, number: row.number }
}

/** Columns of the readiness table: document, reasons and status first so they stay visible on a tablet; site is hidden on tablets only and stays in the CSV. */
export function useReadinessColumns(
  legalEntityId: string,
  onBackfill: (target: BackfillTarget) => void,
  onSetCreditorAccount: (vendor: CreditorAccountVendor) => void,
): ColumnDef<AccountingExportReadinessDocument>[] {
  const { t } = useTranslation('finance')
  const missing = t('placeholders.missing', { ns: 'common' })
  const whatToDo = useWhatToDoTexts()

  return useMemo(
    () => [
      {
        accessorKey: 'number',
        meta: { mobile: 'title' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.document')} />,
        cell: ({ row }) => (
          <div className="font-medium">
            {row.original.number ?? t('shared.draftLabel', { date: formatDate(row.original.date) })}
          </div>
        ),
      },
      {
        id: 'reasons',
        meta: { mobile: 'details' },
        enableSorting: false,
        accessorFn: (row) => row.blockers.map((blocker) => blocker.code).join(' '),
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.reasons')} />,
        cell: ({ row }) =>
          row.original.blockers.length === 0 ? (
            <div>{missing}</div>
          ) : (
            <ul className="min-w-0 max-w-[360px] space-y-2 whitespace-normal break-words">
              {row.original.blockers.map((blocker) => (
                <li key={blocker.code} className="text-sm">
                  <span className="font-medium">{t(`accountingExportReadiness.blockers.${blocker.code}`)}</span>
                  <div
                    role="presentation"
                    data-csv-skip
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
                    }}
                  >
                  <details className="text-xs text-muted-foreground">
                    <summary className="flex min-h-11 cursor-pointer items-center sm:min-h-0 sm:pointer-coarse:min-h-11">
                      {t('accountingExportReadiness.whatToDoLabel')}
                    </summary>
                    <p className="whitespace-normal">
                      {blocker.lines?.length
                        ? t('accountingExportReadiness.missingAccount.whatToDo', {
                            positions: blocker.lines
                              .map((line) =>
                                t('accountingExportReadiness.missingAccount.position', {
                                  number: line.lineNumber,
                                  description: line.description,
                                }),
                              )
                              .join(', '),
                          })
                        : whatToDo[blocker.code]}
                    </p>
                  </details>
                  </div>
                  {blocker.lines?.length ? (
                    <div
                      role="presentation"
                      data-csv-skip
                      className="pointer-coarse:mt-2"
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
                      }}
                    >
                      <BackfillButton
                        onClick={() => onBackfill(backfillTargetOf(row.original, blocker))}
                      />
                    </div>
                  ) : null}
                  <div
                    role="presentation"
                    data-csv-skip
                    className="block pointer-coarse:mt-2"
                    onClick={(event) => event.stopPropagation()}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
                    }}
                  >
                    <BlockerAction
                      code={blocker.code}
                      row={row.original}
                      legalEntityId={legalEntityId}
                      onSetCreditorAccount={onSetCreditorAccount}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ),
      },
      {
        accessorKey: 'status',
        meta: { mobile: 'status' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.status')} />,
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: 'exported',
        meta: { mobile: 'additional' },
        enableSorting: false,
        accessorFn: (row) => exportedText(row, t),
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('accountingExportReadiness.exportStatus.column')} />,
        cell: ({ row }) => (
          <div>
            <div>{exportedText(row.original, t)}</div>
            {row.original.changedSinceExport ? (
              <div className="text-xs font-medium text-warning">{t('accountingExportReadiness.exportStatus.changed')}</div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: 'date',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.date')} />,
        meta: { mobile: 'additional', csv: 'date' },
        cell: ({ row }) => (
          <div>
            <time dateTime={row.original.date}>{formatDate(row.original.date)}</time>
          </div>
        ),
      },
      {
        accessorKey: 'kind',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.type')} />,
        cell: ({ row }) => <div>{t(`accountingExportReadiness.documentKind.${row.original.kind}`)}</div>,
      },
      {
        id: 'party',
        meta: { mobile: 'additional' },
        accessorFn: (row) => row.partyName ?? '',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('accountingExportReadiness.partyColumn')} />,
        cell: ({ row }) => <div className="max-w-[240px] truncate">{row.original.partyName ?? missing}</div>,
      },
      {
        id: 'gross',
        // Excel (de) sums the CSV only as plain numbers, so the amount and its currency are separate cells.
        meta: {
          mobile: 'trailing',
          csv: {
            parts: [
              { id: 'gross', header: t('accountingExportReadiness.grossColumn') },
              { id: 'currency', header: t('legacyOpenItems.csv.currency') },
            ],
          },
        },
        accessorFn: (row) => Number(row.grossTotal ?? 0),
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title={t('accountingExportReadiness.grossColumn')}
            className="justify-end"
          />
        ),
        cell: ({ row }) => (
          <div className="text-right tabular-nums">
            {row.original.grossTotal === null ? <span className="max-md:hidden">{missing}</span> : formatCurrency(row.original.grossTotal)}
            <span hidden data-csv-part="gross" data-csv-value={csvDecimal(row.original.grossTotal)} />
            <span hidden data-csv-part="currency" data-csv-value={row.original.grossTotal === null ? '' : GROSS_CURRENCY} />
          </div>
        ),
      },
      {
        id: 'site',
        accessorFn: (row) => row.site?.code ?? '',
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('columns.site')} />,
        meta: { mobile: 'hidden', hideOnTablet: true, alwaysExport: true, label: t('columns.site') },
        cell: ({ row }) => <div>{row.original.site?.code ?? missing}</div>,
      },
    ],
    [t, missing, whatToDo, legalEntityId, onBackfill, onSetCreditorAccount],
  )
}
