import type { ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import type { Invoice } from '@/api/types'
import { CreditNoteLineQuantityInput } from '@/components/finance/credit-note-line-quantity-input'
import { RecordTable, type RecordColumn } from '@/components/page/RecordTable'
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
import { EmptyValue } from '@/components/ui/empty-value'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { readCreditLineAmounts, type CreditLineAmounts } from '@/lib/credit-note-amounts'
import { addableDraftLines, newDraftLine, type DraftLineState } from '@/lib/credit-note-draft-lines'
import { readCreditAmountNet } from '@/lib/credit-note-net-amount'
import { formatPercent, formatQuantity, formatQuantityInput } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import type { CreditNoteDraft } from './useCreditNoteDraft'

type CreditedItem = CreditNoteResponseDto['items'][number]

/** One credited line as the table shows it; `draftLine` holds what is typed while the note can be edited. */
type CreditedLine = {
  itemId: string
  quantity: string
  description: string
  /** A price reduction credits an amount and has no quantity. */
  isAmountCredit: boolean
  amounts: CreditLineAmounts | null
  draftLine: DraftLineState | undefined
}

function updateDraftLines(draft: CreditNoteDraft, lines: DraftLineState[]) {
  draft.setLines(lines)
  draft.queueAutoSave({ lines })
}

function editDraftLine(draft: CreditNoteDraft, itemId: string, change: Partial<DraftLineState>) {
  updateDraftLines(draft, draft.lines.map((line) => (line.originalItemId === itemId ? { ...line, ...change } : line)))
}

/** An input of a line with its error below, at one width in every row. */
function LineField({ id, draft, itemId, note, children }: { id: string; draft: CreditNoteDraft; itemId: string; note?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation('finance')
  const error = draft.lineValidationErrors.get(itemId)
  return (
    <div className="inline-flex w-32 flex-col whitespace-normal font-normal text-foreground">
      {children}
      {note}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">
          {'params' in error ? t(error.key, error.params) : t(error.key)}
        </p>
      ) : null}
    </div>
  )
}

/** What the two inputs of a line share. */
function lineInputProps(id: string, hasError: boolean) {
  return { id, className: 'text-right', 'aria-invalid': hasError, 'aria-describedby': hasError ? `${id}-error` : undefined }
}

function QuantityField({ line, draft }: { line: CreditedLine; draft: CreditNoteDraft }) {
  const id = `credit-line-quantity-${line.itemId}`
  return (
    <LineField id={id} draft={draft} itemId={line.itemId}>
      <CreditNoteLineQuantityInput
        {...lineInputProps(id, draft.lineValidationErrors.has(line.itemId))}
        description={line.description}
        value={line.draftLine?.quantity ?? formatQuantityInput(line.quantity)}
        onChange={(event) => editDraftLine(draft, line.itemId, { quantity: event.target.value })}
      />
    </LineField>
  )
}

/** Net amount of a price reduction, limited by the remaining net of the invoice line. */
function AmountField({ line, value, draft }: { line: CreditedLine; value: string; draft: CreditNoteDraft }) {
  const { t } = useTranslation('finance')
  const id = `credit-line-amount-${line.itemId}`
  const remainingNet = draft.remainingByItemId.get(line.itemId)?.remainingNet
  const note = remainingNet === undefined ? null : (
    <p className="mt-1 text-xs text-muted-foreground">
      {t('creditNotes.detail.remainingNetLimit', { amount: formatCurrency(Number(remainingNet)) })}
    </p>
  )
  return (
    <LineField id={id} draft={draft} itemId={line.itemId} note={note}>
      <Input
        {...lineInputProps(id, draft.lineValidationErrors.has(line.itemId))}
        inputMode="decimal"
        aria-label={t('creditNotes.amountInputAria', { description: line.description })}
        value={value}
        onChange={(event) => editDraftLine(draft, line.itemId, { netAmount: event.target.value })}
      />
    </LineField>
  )
}

/** Removes one line from the draft; the draft keeps at least one line, so the last one has no button. */
function RemoveLineButton({ line, draft }: { line: CreditedLine; draft: CreditNoteDraft }) {
  const { t } = useTranslation('finance')
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-11"
      aria-label={t('creditNotes.detail.removeLine', { description: line.description })}
      data-action-exempt="ui-state"
      onClick={() => updateDraftLines(draft, draft.lines.filter(({ originalItemId }) => originalItemId !== line.itemId))}
    >
      <Trash2 aria-hidden="true" />
    </Button>
  )
}

/** The lines to show: while editing, the draft's own lines, so added and removed ones appear before the save. */
function visibleItems(creditNote: CreditNoteResponseDto, draft: CreditNoteDraft, canEditDraft: boolean): CreditedItem[] {
  if (!canEditDraft || draft.lines.length === 0) return creditNote.items
  const saved = new Map(creditNote.items.map((item) => [item.originalInvoiceItemId, item]))
  return draft.lines.map(
    ({ originalItemId }) =>
      saved.get(originalItemId) ?? { id: originalItemId, originalInvoiceItemId: originalItemId, quantity: '0', snapshot: null },
  )
}

function creditedLine(item: CreditedItem, invoice: Invoice | undefined, draft: CreditNoteDraft): CreditedLine {
  const itemId = item.originalInvoiceItemId
  const draftLine = draft.lines.find((line) => line.originalItemId === itemId)
  return {
    itemId,
    quantity: item.quantity,
    description: invoice?.items.find((line) => line.id === itemId)?.description ?? itemId.slice(0, 8),
    isAmountCredit: draftLine?.netAmount !== undefined || readCreditAmountNet(item.snapshot) !== undefined,
    amounts: readCreditLineAmounts(item.snapshot),
    draftLine,
  }
}

type ColumnOptions = { draft: CreditNoteDraft; canEditDraft: boolean; canRemove: boolean }

/** On a phone the field that is typed in stands beside the button of the line. */
function phonePlaces({ draft, canEditDraft }: ColumnOptions) {
  if (!canEditDraft) return { quantity: undefined, net: 'amount' } as const
  const typesAmounts = draft.lines.some((line) => line.netAmount !== undefined)
  return typesAmounts ? ({ quantity: undefined, net: 'input' } as const) : ({ quantity: 'input', net: 'amount' } as const)
}

const amountCell = (pick: (amounts: CreditLineAmounts) => string) => ({ amounts }: CreditedLine) => (amounts ? pick(amounts) : <EmptyValue />)

/** One set of columns for reading and editing; what can still be credited matters only while editing. */
function lineColumns(t: TFunction<'finance'>, options: ColumnOptions): RecordColumn<CreditedLine>[] {
  const { draft, canEditDraft, canRemove } = options
  const phone = phonePlaces(options)
  const net = amountCell((amounts) => formatCurrency(amounts.net))
  const quantity = (line: CreditedLine) => {
    if (line.isAmountCredit) return <EmptyValue />
    return canEditDraft ? <QuantityField line={line} draft={draft} /> : formatQuantity(line.quantity)
  }
  const remaining = ({ itemId, isAmountCredit }: CreditedLine) => {
    const left = draft.remainingByItemId.get(itemId)
    return left && !isAmountCredit ? formatQuantity(left.remainingQuantity) : <EmptyValue />
  }
  const lineNet = (line: CreditedLine) => {
    const typed = line.draftLine?.netAmount
    return canEditDraft && typed !== undefined ? <AmountField line={line} value={typed} draft={draft} /> : net(line)
  }
  return [
    {
      id: 'description',
      header: t('columns.description'),
      cell: ({ isAmountCredit, description }) => (isAmountCredit ? t('creditNotes.detail.priceReduction', { description }) : description),
      phone: 'title',
    },
    { id: 'quantity', header: t('columns.qty'), kind: 'number', phone: phone.quantity, cell: quantity },
    ...(canEditDraft ? [{ id: 'remaining', header: t('creditNotes.detail.remaining'), kind: 'number' as const, cell: remaining }] : []),
    { id: 'unitPrice', header: t('columns.unitPrice'), kind: 'number', cell: amountCell((amounts) => formatCurrency(amounts.unitPrice)) },
    { id: 'taxRate', header: t('columns.taxPercent'), kind: 'number', cell: amountCell((amounts) => formatPercent(amounts.taxRate)) },
    { id: 'net', header: t('creditNotes.detail.lineNet'), kind: 'number', phone: phone.net, cell: lineNet },
    ...(canRemove
      ? [{ id: 'remove', header: t('creditNotes.detail.removeColumn'), kind: 'action' as const, cell: (line: CreditedLine) => <RemoveLineButton line={line} draft={draft} /> }]
      : []),
  ]
}

function AddLineSelect({ invoiceItems, draft }: { invoiceItems: Invoice['items']; draft: CreditNoteDraft }) {
  const { t } = useTranslation('finance')
  const options = addableDraftLines(draft.lines, invoiceItems, draft.remainingByItemId)
  if (options.length === 0) return null
  const label = t('creditNotes.detail.addLine')

  return (
    <Select value="" onValueChange={(itemId) => updateDraftLines(draft, [...draft.lines, newDraftLine(draft.lines, itemId)])}>
      <SelectTrigger className="w-full max-sm:min-h-11 pointer-coarse:min-h-11" aria-label={label}>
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

type Props = {
  creditNote: CreditNoteResponseDto
  originalInvoice: Invoice | undefined
  draft: CreditNoteDraft
  canEditDraft: boolean
}

/** The credited lines; in a draft the same table is the editor. */
export function CreditNoteLines({ creditNote, originalInvoice, draft, ...props }: Props) {
  const { t } = useTranslation('finance')
  // A billing error credits the whole rest, so its lines stay as they are.
  const canEditDraft = props.canEditDraft && !creditNote.billingError
  const lines = visibleItems(creditNote, draft, canEditDraft).map((item) => creditedLine(item, originalInvoice, draft))
  // Margin-scheme invoices only allow full-document credits, so their lines stay as they are.
  const canChangeLines = canEditDraft && originalInvoice !== undefined && originalInvoice.tax_mode !== 'MARGIN_SCHEME'
  const columns = lineColumns(t, { draft, canEditDraft, canRemove: canChangeLines && lines.length > 1 })

  return (
    <>
      <RecordTable
        label={t('creditNotes.detail.creditedLines')}
        columns={columns}
        groups={[{ id: 'lines', rows: lines }]}
        rowId={(line) => line.itemId}
        empty={t('creditNotes.detail.noLines')}
      />
      {canChangeLines ? <AddLineSelect invoiceItems={originalInvoice.items} draft={draft} /> : null}
    </>
  )
}

type FinalizeDialogProps = {
  open: boolean
  /** The deliveries of the invoice can be billed again afterwards. */
  billingError: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

export function FinalizeDialog({ open, billingError, onOpenChange, onConfirm }: FinalizeDialogProps) {
  const { t } = useTranslation('finance')
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('creditNotes.detail.finalizeDialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('creditNotes.detail.finalizeDialog.description')}
            {billingError ? ` ${t('creditNotes.detail.finalizeDialog.billingError')}` : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{t('creditNotes.detail.finalizeDialog.confirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
