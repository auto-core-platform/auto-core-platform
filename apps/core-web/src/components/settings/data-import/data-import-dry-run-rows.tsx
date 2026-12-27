import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { ImportJobRow } from '@/api/imports'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatImportFieldLabel, translateEnum } from '@/lib/i18n/enum-labels'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'

import type { PriceLossAcceptance } from './data-import-loss-acceptance'
import type { ImportEntityTypeUi } from './import-field-labels'
import { rowPriceCheck } from './import-price-loss'
import { DataImportRowNameInfo, type SameCustomerChoice } from './data-import-email-match'
import { DryRunReadValues, DryRunRecordCell } from './data-import-row-record'
import { isRowPriceJump } from './import-price-jump'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'

type DataImportDryRunRowProps = {
  row: ImportJobRow
  entityType: ImportEntityTypeUi
  thresholdPercent: number
  acceptAllPriceJumps: boolean
  acceptedRowNumbers: number[]
  onToggleRowAcceptance: (rowNo: number, accepted: boolean) => void
  priceLosses?: PriceLossAcceptance
  markCreated: boolean
  sameCustomer?: SameCustomerChoice
}

/** Legacy documents have no wizard entity type, so their amount columns have own labels. */
const LEGACY_AMOUNT_CODES = new Set(['IMPORT_AMOUNT_OUT_OF_RANGE', 'IMPORT_LEGACY_NEGATIVE_TOTAL'])

type DryRunIssue = {
  code?: string
  field?: string
}

function formatIssueMessage(entityType: ImportEntityTypeUi, issue: DryRunIssue): string {
  const message = getErrorMessage({ data: issue })
  // The quantity text names its column itself, and opening stock has no wizard field labels.
  if (!issue.field || issue.code === 'IMPORT_QUANTITY_NOT_WHOLE') return message
  if (LEGACY_AMOUNT_CODES.has(issue.code ?? '')) {
    return `${message} (${translateEnum('importAmountField', issue.field)})`
  }

  const fieldLabel = issue.field.startsWith('custom_fields.')
    ? issue.field.slice('custom_fields.'.length)
    : formatImportFieldLabel(entityType, issue.field)
  return `${message} (${fieldLabel})`
}

const EMAIL_IN_USE_CODES = new Set(['CUSTOMER_EMAIL_IN_USE', 'VENDOR_EMAIL_IN_USE'])

/** A supplier row always explains itself; a customer row only when it names the other holder (AUT-4311). */
function isExplainedElsewhere(row: ImportJobRow, code: string): boolean {
  if (!EMAIL_IN_USE_CODES.has(code)) return false
  if (code !== 'CUSTOMER_EMAIL_IN_USE') return true
  return Boolean((row.normalized as { email_match?: unknown } | null)?.email_match)
}

function listedWarnings(row: ImportJobRow): DryRunIssue[] {
  const warnings = (row.warnings ?? []) as DryRunIssue[]
  return warnings.filter((issue) => !isExplainedElsewhere(row, issue.code ?? ''))
}

/** The issue list, or a dash when the row has nothing to report at all. */
function issueText(row: ImportJobRow, issues: string[]): string | null {
  if (issues.length > 0) return issues.join('\n')
  return (row.warnings ?? []).length > 0 ? null : '—'
}

/** Labor rows with a source make carry the prefixed code; show it as planned. */
function makeScopedLaborCode(entityType: ImportEntityTypeUi, row: ImportJobRow): string | null {
  if (entityType !== 'LABOR_OPERATION') return null
  const normalized = row.normalized as { make?: unknown; code?: unknown } | null
  return normalized && typeof normalized.make === 'string' && typeof normalized.code === 'string'
    ? normalized.code
    : null
}

/** After an aborted import: whether this planned new record was written. */
function DryRunCreatedState(props: { row: ImportJobRow; show: boolean }) {
  const { t } = useTranslation('settings')
  if (!props.show || props.row.action !== 'CREATE') return null
  return (
    <div data-testid={`import-row-state-${props.row.row_no}`} className="text-xs text-muted-foreground">
      {props.row.entity_id
        ? t('dataImport.dryRun.rowState.created')
        : t('dataImport.dryRun.rowState.notCreated')}
    </div>
  )
}

/** Labor rows show the time in hours, so that a wrong unit is noticed. */
function DryRunLaborHours(props: { row: ImportJobRow }) {
  const { t } = useTranslation('settings')
  const hours = (props.row.normalized as { standard_hours?: unknown } | null)?.standard_hours
  if (typeof hours !== 'number') return null
  return (
    <div data-testid={`dry-run-hours-${props.row.row_no}`} className="whitespace-nowrap font-sans">
      {t('dataImport.dryRun.laborHours', { hours: formatNumber(hours) })}
    </div>
  )
}

function DryRunPlannedCode(props: { rowNo: number; code: string | null }) {
  if (!props.code) return null
  return (
    <div data-testid={`dry-run-code-${props.rowNo}`} className="text-muted-foreground">
      {props.code}
    </div>
  )
}

function DryRunRowLoss(props: { row: ImportJobRow; priceLosses?: PriceLossAcceptance }) {
  const { t } = useTranslation(['settings', 'common'])
  const losses = props.priceLosses
  if (!losses || !rowPriceCheck(props.row)) return null
  const rowNo = props.row.row_no
  return (
    <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
      <Checkbox
        id={`accept-loss-${rowNo}`}
        checked={losses.acceptAll || losses.acceptedRowNumbers.includes(rowNo)}
        disabled={losses.acceptAll}
        onCheckedChange={(checked) => losses.onToggleRow(rowNo, checked === true)}
      />
      {t('dataImport.dryRun.priceLosses.acceptRow')}
    </label>
  )
}

function DryRunPriceCheckBadge(props: { row: ImportJobRow }) {
  const { t } = useTranslation(['settings', 'common'])
  const check = rowPriceCheck(props.row)
  if (!check) return null
  return (
    <Badge variant="destructive" className="text-xs whitespace-nowrap">
      {t(
        check === 'BELOW_COST'
          ? 'dataImport.dryRun.filter.belowCost'
          : 'dataImport.dryRun.filter.noMarkup',
      )}
    </Badge>
  )
}

/** A supplier who is not the part's main supplier changes only the own article. */
function DryRunOfferOnlyBadge(props: { row: ImportJobRow }) {
  const { t } = useTranslation('settings')
  const scope = (props.row.normalized as { price_scope?: unknown } | null)?.price_scope
  if (scope !== 'SUPPLIER_ONLY') return null
  return (
    <Badge variant="secondary" className="text-xs whitespace-nowrap">
      {t('dataImport.dryRun.offerOnlyBadge')}
    </Badge>
  )
}

const ACTION_LABEL_KEYS = {
  CREATE: 'dataImport.dryRun.filter.create',
  UPDATE: 'dataImport.dryRun.filter.update',
  SKIP: 'dataImport.dryRun.filter.skip',
  ERROR: 'dataImport.dryRun.filter.error',
} as const

function DataImportDryRunRow(props: DataImportDryRunRowProps) {
  const [expanded, setExpanded] = React.useState(false)
  const { t } = useTranslation(['settings', 'common', 'errors'])
  const row = props.row
  const isPriceJump = isRowPriceJump(row)
  const errors = (row.errors ?? []) as DryRunIssue[]
  // The shared e-mail warning has its own hint with name and choice below the list.
  const warnings = listedWarnings(row)
  const issues = [
    ...errors.map((issue) => {
      const message = formatIssueMessage(props.entityType, issue)
      return t('dataImport.dryRun.issueError', { message })
    }),
    ...warnings.map((issue) => {
      const message = issue.code === 'CUSTOMER_VAT_ID_INVALID'
        ? t('dataImport.dryRun.vatIdIgnored')
        : formatIssueMessage(props.entityType, issue)
      return t('dataImport.dryRun.issueWarning', { message })
    }),
  ]

  const computedCode = makeScopedLaborCode(props.entityType, row)

  return (
    <>
    <TableRow>
      <TableCell>{row.row_no}</TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <span>{t(ACTION_LABEL_KEYS[row.action])}</span>
          {isPriceJump ? (
            <Badge variant="destructive" className="text-xs">
              {t('dataImport.dryRun.priceJumps.badge', {
                percent: formatNumber(props.thresholdPercent),
              })}
            </Badge>
          ) : null}
          <DryRunPriceCheckBadge row={row} />
          <DryRunOfferOnlyBadge row={row} />
        </div>
        <DryRunCreatedState row={row} show={props.markCreated} />
      </TableCell>
      <TableCell className="min-w-32 max-w-xs">
        <DryRunRecordCell
          row={row}
          entityType={props.entityType}
          expanded={expanded}
          onToggle={() => setExpanded((open) => !open)}
        />
      </TableCell>
      <TableCell className="font-mono text-xs">
        {typeof row.external_id === 'string'
          ? row.external_id
          : row.external_id
            ? String(row.external_id)
            : '—'}
        <DryRunPlannedCode rowNo={row.row_no} code={computedCode} />
        <DryRunLaborHours row={row} />
      </TableCell>
      <TableCell className="text-xs max-w-md whitespace-pre-wrap">
        <div className="min-w-48 max-sm:max-w-64">
        {issueText(row, issues)}
        <DataImportRowNameInfo row={row} entityType={props.entityType} choice={props.sameCustomer} />
        {props.entityType === 'SUPPLIER_PRICE_LIST' && isPriceJump ? (
          <label className="mt-1 flex max-sm:min-h-11 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox
              id={`accept-row-${row.row_no}`}
              checked={props.acceptAllPriceJumps || props.acceptedRowNumbers.includes(row.row_no)}
              disabled={props.acceptAllPriceJumps}
              onCheckedChange={(checked) => props.onToggleRowAcceptance(row.row_no, checked === true)}
            />
            {t('dataImport.dryRun.priceJumps.acceptRow')}
          </label>
        ) : null}
        <DryRunRowLoss row={row} priceLosses={props.priceLosses} />
        </div>
      </TableCell>
    </TableRow>
    {expanded ? (
      <TableRow>
        <TableCell colSpan={5} className="bg-muted/30">
          <div className="sticky left-4 w-max max-w-[calc(100vw-6rem)]">
            <DryRunReadValues row={row} entityType={props.entityType} />
          </div>
        </TableCell>
      </TableRow>
    ) : null}
    </>
  )
}

export type DataImportDryRunRowsProps = {
  rows: ImportJobRow[]
  isLoading: boolean
  entityType: ImportEntityTypeUi
  thresholdPercent: number
  acceptAllPriceJumps: boolean
  acceptedRowNumbers: number[]
  onToggleRowAcceptance: (rowNo: number, accepted: boolean) => void
  priceLosses?: PriceLossAcceptance
  markCreated?: boolean
  sameCustomer?: SameCustomerChoice
}

/** Table with the validated rows of the dry-run. */
export function DataImportDryRunRows(props: DataImportDryRunRowsProps) {
  const { t } = useTranslation(['settings', 'common'])

  return (
    <div className="overflow-x-auto border rounded-md max-h-96">
      {props.isLoading ? (
        <SettingsTabLoadingState className="p-6" label={t('dataImport.dryRun.loadingRows')} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>{t('dataImport.dryRun.columns.action')}</TableHead>
              <TableHead>{t('dataImport.dryRun.columns.record')}</TableHead>
              <TableHead>{t('dataImport.dryRun.columns.externalId')}</TableHead>
              <TableHead>{t('dataImport.dryRun.columns.issues')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.rows.map((row) => (
              <DataImportDryRunRow
                key={row.row_no}
                row={row}
                entityType={props.entityType}
                thresholdPercent={props.thresholdPercent}
                acceptAllPriceJumps={props.acceptAllPriceJumps}
                acceptedRowNumbers={props.acceptedRowNumbers}
                onToggleRowAcceptance={props.onToggleRowAcceptance}
                priceLosses={props.priceLosses}
                markCreated={props.markCreated === true}
                sameCustomer={props.sameCustomer}
              />
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
