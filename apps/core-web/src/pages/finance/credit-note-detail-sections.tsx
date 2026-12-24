import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import type { Invoice } from '@/api/types'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CreditNoteLineQuantityInput } from '@/components/finance/credit-note-line-quantity-input'
import { DateField } from '@/components/ui/date-field'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { isAfterDateInput, latestNotFutureDateInput } from '@/lib/date-utils'
import { readCreditAmountNet } from '@/lib/credit-note-net-amount'
import { addableDraftLines, newDraftLine, type DraftLineState } from '@/lib/credit-note-draft-lines'
import { formatDateShort, formatIsoDateOnlyLocalized, formatPercent, formatQuantity, formatQuantityInput } from '@/lib/format'
import { readCreditLineAmounts } from '@/lib/credit-note-amounts'
import { formatInvoiceCustomerName } from '@/api/invoice-list'
import { formatCurrency } from '@/lib/utils'
import { creditNoteDisplayTitle } from './credit-note-title'
import { creditNoteStatusLabel } from './credit-note-status-label'
import type { CreditNoteDraft } from './useCreditNoteDraft'

export function useCreditNoteTitleText(creditNote: CreditNoteResponseDto | undefined, originalInvoice: Invoice | undefined) {
  const { t } = useTranslation('finance')
  if (!creditNote) return undefined
  return creditNoteDisplayTitle(t, {
    creditNumber: creditNote.creditNumber,
    invoiceNumber: originalInvoice?.invoice_number ?? creditNote.originalInvoiceNumber,
    customerName: originalInvoice?.customer ? formatInvoiceCustomerName(originalInvoice) : creditNote.customerName,
    status: creditNote.status,
  })
}

/** Heading text: the credit number, or a draft name from invoice and customer, plus the status badge. */
export function CreditNoteTitle({
  creditNote,
  originalInvoice,
}: {
  creditNote: CreditNoteResponseDto
  originalInvoice?: Invoice
}) {
  const { t } = useTranslation('finance')
  const title = useCreditNoteTitleText(creditNote, originalInvoice)

  return (
    <span className="flex items-center gap-3">
      {title}
      <StatusBadge status={creditNote.status} label={creditNoteStatusLabel(t, creditNote.status)} />
    </span>
  )
}

function CreditNoteReasonField({
  creditNote,
  draft,
  canEditDraft,
}: {
  creditNote: { reason: string }
  draft: CreditNoteDraft
  canEditDraft: boolean
}) {
  const { t } = useTranslation('finance')
  const missing = canEditDraft && !draft.reason.trim()
  return (
    <div className="space-y-2">
      <Label
        htmlFor="credit-note-reason"
        className={canEditDraft ? "after:ml-0.5 after:text-destructive after:content-['*']" : undefined}
      >
        {t('columns.reason')}
      </Label>
      {canEditDraft ? (
        <Input
          id="credit-note-reason"
          value={draft.reason}
          aria-required
          aria-invalid={missing}
          aria-describedby={missing ? 'credit-note-reason-hint' : undefined}
          onChange={(event) => {
            draft.setReason(event.target.value)
            draft.queueAutoSave({ reason: event.target.value })
          }}
        />
      ) : (
        <div className="font-medium">{creditNote.reason}</div>
      )}
      {missing ? (
        <p id="credit-note-reason-hint" role="alert" className="text-xs text-destructive">
          {t('creditNotes.detail.toast.reasonRequired')}
        </p>
      ) : null}
    </div>
  )
}

function CreditNoteDateField({
  creditNote,
  draft,
  invoiceDate,
  canEditDraft,
}: {
  creditNote: CreditNoteResponseDto
  draft: CreditNoteDraft
  invoiceDate: string | undefined
  canEditDraft: boolean
}) {
  const { t, i18n } = useTranslation('finance')
  // The invoice date was set in the site time zone and is never in the future for the API.
  const latestDate = latestNotFutureDateInput(invoiceDate)
  const dateInFuture = isAfterDateInput(draft.date, latestDate)
  const dateBeforeInvoice = draft.dateBeforeInvoice
  const lockedDay = draft.dateLockedDay
  const hint = lockedDay
    ? t('creditNotes.createDialog.lockedDateHint', { date: formatIsoDateOnlyLocalized(lockedDay, i18n.language) })
    : dateBeforeInvoice
      ? t('creditNotes.createDialog.beforeInvoiceDateHint', { date: formatDateShort(invoiceDate) })
      : dateInFuture
        ? t('creditNotes.createDialog.futureDateHint')
        : null
  return (
    <div className="space-y-2">
      <Label htmlFor="credit-note-date">{t('columns.date')}</Label>
      {canEditDraft ? (
        <DateField
          id="credit-note-date"
          minDate={invoiceDate}
          maxDate={latestDate}
          value={draft.date}
          aria-invalid={hint !== null}
          aria-describedby={hint ? 'credit-note-date-hint' : undefined}
          onInvalidChange={draft.invalidDates.report.date}
          onChange={(date) => {
            draft.setDate(date)
            draft.queueAutoSave({ date })
          }}
        />
      ) : (
        <div className="font-medium">{formatDateShort(creditNote.date)}</div>
      )}
      {canEditDraft && hint ? (
        <p id="credit-note-date-hint" role="alert" className="text-xs text-destructive">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function CreditNoteInfoCard({
  creditNote,
  originalInvoice,
  draft,
  canEditDraft,
}: {
  creditNote: CreditNoteResponseDto
  originalInvoice: Invoice | undefined
  draft: CreditNoteDraft
  canEditDraft: boolean
}) {
  const { t } = useTranslation('finance')
  const originalInvoiceLabel = originalInvoice?.invoice_number ?? creditNote.originalInvoiceId.slice(0, 8)
  const invoiceDate = originalInvoice?.date?.slice(0, 10)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('creditNotes.detail.creditInfo')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div>
          <div className="text-muted-foreground">{t('creditNotes.detail.originalInvoice')}</div>
          <Link
            to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', creditNote.originalInvoiceId)}
            className="font-medium text-primary hover:underline"
          >
            {originalInvoiceLabel}
          </Link>
        </div>
        {originalInvoice?.customer ? (
          <div>
            <div className="text-muted-foreground">{t('creditNotes.detail.customer')}</div>
            <Link
              to={APP_ROUTE_PATHS.customerDetail.replace(':id', originalInvoice.customer_id)}
              className="font-medium text-primary hover:underline"
            >
              {formatInvoiceCustomerName(originalInvoice)}
            </Link>
          </div>
        ) : null}
        <CreditNoteDateField creditNote={creditNote} draft={draft} invoiceDate={invoiceDate} canEditDraft={canEditDraft} />
        <CreditNoteReasonField creditNote={creditNote} draft={draft} canEditDraft={canEditDraft} />
      </CardContent>
    </Card>
  )
}

export function CreditNoteTotalsCard({ creditNote }: { creditNote: CreditNoteResponseDto }) {
  const { t } = useTranslation('finance')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('creditNotes.detail.totals')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">{t('creditNotes.detail.net')}</span>
          <span>{formatCurrency(Number(creditNote.totalNet))}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">{t('creditNotes.detail.tax')}</span>
          <span>{formatCurrency(Number(creditNote.totalTax))}</span>
        </div>
        <div className="flex justify-between border-t pt-2 font-semibold">
          <span>{t('creditNotes.detail.gross')}</span>
          <span>{formatCurrency(Number(creditNote.totalGross))}</span>
        </div>
      </CardContent>
    </Card>
  )
}

type CreditedItem = CreditNoteResponseDto['items'][number]

function updateDraftLines(draft: CreditNoteDraft, lines: DraftLineState[]) {
  draft.setLines(lines)
  draft.queueAutoSave({ lines })
}

function editDraftLine(draft: CreditNoteDraft, itemId: string, change: Partial<DraftLineState>) {
  updateDraftLines(draft, draft.lines.map((line) => (line.originalItemId === itemId ? { ...line, ...change } : line)))
}

function LineError({ id, error }: { id: string; error: ReturnType<CreditNoteDraft['lineValidationErrors']['get']> }) {
  const { t } = useTranslation('finance')
  if (!error) return null
  return (
    <p id={id} role="alert" className="mt-1 whitespace-normal text-xs text-destructive">
      {'params' in error ? t(error.key, error.params) : t(error.key)}
    </p>
  )
}

/** Net amount of a price reduction, limited by the remaining net of the invoice line. */
function CreditedAmountInput({
  itemId,
  value,
  description,
  draft,
}: {
  itemId: string
  value: string
  description: string
  draft: CreditNoteDraft
}) {
  const { t } = useTranslation('finance')
  const lineError = draft.lineValidationErrors.get(itemId)
  const inputId = `credit-line-amount-${itemId}`
  const remainingNet = draft.remainingByItemId.get(itemId)?.remainingNet

  return (
    <div className="ml-auto w-24 whitespace-normal text-right">
      <Input
        id={inputId}
        inputMode="decimal"
        className="min-h-11 text-right"
        aria-label={t('creditNotes.amountInputAria', { description })}
        aria-invalid={Boolean(lineError)}
        aria-describedby={lineError ? `${inputId}-error` : undefined}
        value={value}
        onChange={(event) => editDraftLine(draft, itemId, { netAmount: event.target.value })}
      />
      {remainingNet === undefined ? null : (
        <p className="mt-1 text-xs font-normal text-muted-foreground">
          {t('creditNotes.detail.remainingNetLimit', { amount: formatCurrency(Number(remainingNet)) })}
        </p>
      )}
      <LineError id={`${inputId}-error`} error={lineError} />
    </div>
  )
}

function CreditedQuantityInput({
  item,
  description,
  draft,
}: {
  item: CreditedItem
  description: string
  draft: CreditNoteDraft
}) {
  const itemId = item.originalInvoiceItemId
  const lineError = draft.lineValidationErrors.get(itemId)
  const errorId = `credit-line-quantity-${itemId}-error`
  const value = draft.lines.find((line) => line.originalItemId === itemId)?.quantity ?? formatQuantityInput(item.quantity)

  return (
    <div className="ml-auto max-w-[160px]">
      <CreditNoteLineQuantityInput
        className="text-right"
        description={description}
        id={`credit-line-quantity-${itemId}`}
        aria-invalid={Boolean(lineError)}
        aria-describedby={lineError ? errorId : undefined}
        value={value}
        onChange={(event) => editDraftLine(draft, itemId, { quantity: event.target.value })}
      />
      <LineError id={errorId} error={lineError} />
    </div>
  )
}

/** Below Tailwind `sm` the credited lines render as a list instead of the six-column table. */
const PHONE_LINES_BREAKPOINT = 640

type CreditedLinesProps = {
  creditNote: CreditNoteResponseDto
  describeLine: (originalItemId: string) => string
  draft: CreditNoteDraft
  canEditDraft: boolean
}

function useCreditedLineView(item: CreditedItem, describeLine: (id: string) => string, draft: CreditNoteDraft) {
  const { t } = useTranslation('finance')
  const description = describeLine(item.originalInvoiceItemId)
  const remaining = draft.remainingByItemId.get(item.originalInvoiceItemId)
  const missing = t('placeholders.missing', { ns: 'common' })
  const draftNetAmount = draft.lines.find((line) => line.originalItemId === item.originalInvoiceItemId)?.netAmount
  const isAmountCredit = draftNetAmount !== undefined || readCreditAmountNet(item.snapshot) !== undefined
  return {
    description,
    title: isAmountCredit ? t('creditNotes.detail.priceReduction', { description }) : description,
    isAmountCredit,
    remaining: remaining && !isAmountCredit ? formatQuantity(remaining.remainingQuantity) : missing,
    amounts: readCreditLineAmounts(item.snapshot),
    netAmount: draftNetAmount,
    missing,
  }
}

function CreditedQuantity({ item, view, draft, canEditDraft }: { item: CreditedItem; view: ReturnType<typeof useCreditedLineView>; draft: CreditNoteDraft; canEditDraft: boolean }) {
  if (view.isAmountCredit) return <>{view.missing}</>
  if (canEditDraft) return <CreditedQuantityInput item={item} description={view.description} draft={draft} />
  return <>{formatQuantity(item.quantity)}</>
}

function CreditedNet({ item, view, draft, canEditDraft }: { item: CreditedItem; view: ReturnType<typeof useCreditedLineView>; draft: CreditNoteDraft; canEditDraft: boolean }) {
  if (canEditDraft && view.netAmount !== undefined) {
    return <CreditedAmountInput itemId={item.originalInvoiceItemId} value={view.netAmount} description={view.description} draft={draft} />
  }
  return <>{view.amounts ? formatCurrency(view.amounts.net) : view.missing}</>
}

/** Removes one line from the draft; the draft keeps at least one line, so the last one has no button. */
function RemoveLineButton({ itemId, description, draft }: { itemId: string; description: string; draft: CreditNoteDraft }) {
  const { t } = useTranslation('finance')
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-11 shrink-0"
      aria-label={t('creditNotes.detail.removeLine', { description })}
      data-action-exempt="ui-state"
      onClick={() => updateDraftLines(draft, draft.lines.filter((line) => line.originalItemId !== itemId))}
    >
      <Trash2 aria-hidden="true" />
    </Button>
  )
}

type CreditedLineProps = { item: CreditedItem; canRemove: boolean } & Omit<CreditedLinesProps, 'creditNote'>

function CreditedLineRow({ item, describeLine, draft, canEditDraft, canRemove }: CreditedLineProps) {
  const view = useCreditedLineView(item, describeLine, draft)
  const { amounts, missing } = view
  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col items-start">
          <span>{view.title}</span>
          {canRemove ? (
            <RemoveLineButton itemId={item.originalInvoiceItemId} description={view.description} draft={draft} />
          ) : null}
        </div>
      </TableCell>
      <TableCell className="text-right">
        <CreditedQuantity item={item} view={view} draft={draft} canEditDraft={canEditDraft} />
      </TableCell>
      <TableCell className="text-right text-muted-foreground">{view.remaining}</TableCell>
      <TableCell className="text-right">{amounts ? formatCurrency(amounts.unitPrice) : missing}</TableCell>
      <TableCell className="text-right">{amounts ? formatPercent(amounts.taxRate) : missing}</TableCell>
      <TableCell className="text-right font-medium">
        <CreditedNet item={item} view={view} draft={draft} canEditDraft={canEditDraft} />
      </TableCell>
    </TableRow>
  )
}

/** One credited line on a phone: description, then label/value pairs, the net amount last. */
function CreditedLinePhone({ item, describeLine, draft, canEditDraft, canRemove, showRestHint }: CreditedLineProps & { showRestHint: boolean }) {
  const { t } = useTranslation('finance')
  const view = useCreditedLineView(item, describeLine, draft)
  const { amounts, missing } = view
  const pairs: [ReactNode, ReactNode][] = [
    [t('columns.qty'), <CreditedQuantity key="qty" item={item} view={view} draft={draft} canEditDraft={canEditDraft} />],
    [
      <span key="rest" className="inline-flex items-center gap-1">
        {t('columns.remaining')}
        {showRestHint ? (
          <InfoHint label={t('creditNotes.detail.remainingHintLabel')} data-testid="credit-note-remaining-hint">
            {t('creditNotes.detail.remainingHint')}
          </InfoHint>
        ) : null}
      </span>,
      view.remaining,
    ],
    [t('columns.unitPrice'), amounts ? formatCurrency(amounts.unitPrice) : missing],
    [t('columns.taxPercent'), amounts ? formatPercent(amounts.taxRate) : missing],
  ]
  return (
    <li className="space-y-2 py-3" data-testid="credit-note-phone-line">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 break-words font-medium">{view.title}</div>
        {canRemove ? (
          <RemoveLineButton itemId={item.originalInvoiceItemId} description={view.description} draft={draft} />
        ) : null}
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {pairs.map(([label, value], index) => (
          <div key={index} className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex justify-between gap-3 font-medium">
        <span>{t('creditNotes.detail.lineNet')}</span>
        <div className="whitespace-nowrap text-right tabular-nums">
          <CreditedNet item={item} view={view} draft={draft} canEditDraft={canEditDraft} />
        </div>
      </div>
    </li>
  )
}

/** The lines to show: while editing, the draft's own lines, so added and removed ones appear before the save. */
function visibleLines(creditNote: CreditNoteResponseDto, draft: CreditNoteDraft, canEditDraft: boolean): CreditedItem[] {
  if (!canEditDraft || draft.lines.length === 0) return creditNote.items
  const saved = new Map(creditNote.items.map((item) => [item.originalInvoiceItemId, item]))
  return draft.lines.map(
    ({ originalItemId }) =>
      saved.get(originalItemId) ?? { id: originalItemId, originalInvoiceItemId: originalItemId, quantity: '0', snapshot: null },
  )
}

function AddLineSelect({ invoiceItems, draft }: { invoiceItems: Invoice['items']; draft: CreditNoteDraft }) {
  const { t } = useTranslation('finance')
  const options = addableDraftLines(draft.lines, invoiceItems, draft.remainingByItemId)
  if (options.length === 0) return null
  const label = t('creditNotes.detail.addLine')

  return (
    <Select value="" onValueChange={(itemId) => updateDraftLines(draft, [...draft.lines, newDraftLine(draft.lines, itemId)])}>
      <SelectTrigger className="mt-4 min-h-11 w-full sm:w-72" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {options.map((item) => (
          <SelectItem key={item.id} value={item.id} className="min-h-11">
            {item.description}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function CreditedLinesCard({
  creditNote,
  originalInvoice,
  draft,
  canEditDraft,
}: {
  creditNote: CreditNoteResponseDto
  originalInvoice: Invoice | undefined
  draft: CreditNoteDraft
  canEditDraft: boolean
}) {
  const { t } = useTranslation('finance')
  const isPhone = useIsBelowWidth(PHONE_LINES_BREAKPOINT)
  const describeLine = (originalItemId: string) =>
    originalInvoice?.items.find((item) => item.id === originalItemId)?.description ?? originalItemId.slice(0, 8)
  const items = visibleLines(creditNote, draft, canEditDraft)
  // Margin-scheme invoices only allow full-document credits, so their lines stay as they are.
  const canChangeLines = canEditDraft && originalInvoice !== undefined && originalInvoice.tax_mode !== 'MARGIN_SCHEME'
  const canRemove = canChangeLines && items.length > 1

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('creditNotes.detail.creditedLines')}</CardTitle>
      </CardHeader>
      <CardContent>
        {isPhone ? (
          <ul className="divide-y">
            {items.map((item, index) => (
              // "Rest" is explained once, on the first line (the table explains it once in its header).
              <CreditedLinePhone key={item.originalInvoiceItemId} item={item} showRestHint={index === 0} canRemove={canRemove} describeLine={describeLine} draft={draft} canEditDraft={canEditDraft} />
            ))}
          </ul>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('columns.description')}</TableHead>
                <TableHead className="text-right">{t('columns.qty')}</TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center justify-end gap-1">
                    {t('columns.remaining')}
                    <InfoHint label={t('creditNotes.detail.remainingHintLabel')} data-testid="credit-note-remaining-hint">
                      {t('creditNotes.detail.remainingHint')}
                    </InfoHint>
                  </span>
                </TableHead>
                <TableHead className="text-right">{t('columns.unitPrice')}</TableHead>
                <TableHead className="text-right">{t('columns.taxPercent')}</TableHead>
                <TableHead className="text-right">{t('creditNotes.detail.lineNet')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <CreditedLineRow key={item.originalInvoiceItemId} item={item} canRemove={canRemove} describeLine={describeLine} draft={draft} canEditDraft={canEditDraft} />
              ))}
            </TableBody>
          </Table>
        )}
        {canChangeLines ? <AddLineSelect invoiceItems={originalInvoice.items} draft={draft} /> : null}
      </CardContent>
    </Card>
  )
}

function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  onConfirm: () => void
}) {
  const { t } = useTranslation('finance')

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function CreditNoteDialogs({
  finalizeOpen,
  setFinalizeOpen,
  onFinalize,
}: {
  finalizeOpen: boolean
  setFinalizeOpen: (open: boolean) => void
  onFinalize: () => void
}) {
  const { t } = useTranslation('finance')

  return (
    <ConfirmDialog
      open={finalizeOpen}
      onOpenChange={setFinalizeOpen}
      title={t('creditNotes.detail.finalizeDialog.title')}
      description={t('creditNotes.detail.finalizeDialog.description')}
      confirmLabel={t('creditNotes.detail.finalizeDialog.confirm')}
      onConfirm={onFinalize}
    />
  )
}
