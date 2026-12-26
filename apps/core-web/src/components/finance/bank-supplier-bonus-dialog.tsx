import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { useFileBankMoney } from '@/api/useBankCustomerMoney'
import { useCreateVendorCreditNote, useVendorCreditNotes, type VendorCreditNote } from '@/api/vendor-credit-notes'
import { VendorCombobox } from '@/components/purchase-invoices/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'
import { bonusCreditNumber, bonusSubmitState, bonusTotal, toggleId, type BonusLine } from './bank-supplier-bonus'

const EMPTY_LINE: BonusLine = { rate: '', amount: '' }

function ExistingNotes({
  notes,
  picked,
  onToggle,
}: {
  notes: readonly VendorCreditNote[]
  picked: readonly string[]
  onToggle: (id: string) => void
}) {
  const { t } = useTranslation('finance')
  if (notes.length === 0) return null
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{t('bankReconciliation.bonus.existing')}</legend>
      {notes.map((note) => (
        <label key={note.id} className="flex min-h-11 items-center gap-2 text-sm">
          <Checkbox checked={picked.includes(note.id)} onCheckedChange={() => onToggle(note.id)} />
          <span className="tabular-nums">
            {note.credit_number} · {formatCurrency(Number(note.total_amount))} · {Number(note.tax_rate)} %
          </span>
        </label>
      ))}
    </fieldset>
  )
}

function TaxLines({ lines, onChange }: { lines: BonusLine[]; onChange: (lines: BonusLine[]) => void }) {
  const { t } = useTranslation('finance')
  const id = useId()
  const set = (index: number, patch: Partial<BonusLine>) =>
    onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)))
  return (
    <div className="space-y-2">
      {lines.map((line, index) => (
        <div key={index} className="flex items-end gap-2">
          <div className="w-24 space-y-1">
            <Label htmlFor={`${id}-rate-${index}`}>{t('bankReconciliation.bonus.rate')}</Label>
            <Input
              id={`${id}-rate-${index}`}
              inputMode="decimal"
              className="min-h-11"
              value={line.rate}
              onChange={(event) => set(index, { rate: event.target.value })}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor={`${id}-amount-${index}`}>{t('bankReconciliation.bonus.gross')}</Label>
            <Input
              id={`${id}-amount-${index}`}
              inputMode="decimal"
              className="min-h-11"
              value={line.amount}
              onChange={(event) => set(index, { amount: event.target.value })}
            />
          </div>
          {lines.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 shrink-0"
              aria-label={t('bankReconciliation.bonus.removeRate')}
              data-action-exempt="ui-state"
              onClick={() => onChange(lines.filter((_, i) => i !== index))}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        data-action-exempt="ui-state"
        onClick={() => onChange([...lines, EMPTY_LINE])}
      >
        <Plus className="mr-2 size-4" aria-hidden="true" />
        {t('bankReconciliation.bonus.addRate')}
      </Button>
    </div>
  )
}

type BonusInput = {
  vendorId: string
  chosen: readonly VendorCreditNote[]
  lines: readonly BonusLine[]
  number: string
  date: string
  document: File
}

/** Records the missing credit notes, then files the transfer against all of them. */
function useBookBonus(transaction: BankTransactionItem) {
  const { t } = useTranslation('finance')
  const [busy, setBusy] = useState(false)
  const create = useCreateVendorCreditNote()
  const file = useFileBankMoney()

  const book = async ({ vendorId, chosen, lines, number, date, document }: BonusInput) => {
    setBusy(true)
    try {
      const created: string[] = []
      for (const line of lines.filter((candidate) => candidate.amount.trim())) {
        const note = await create.mutateAsync({
          vendorId,
          creditNumber: bonusCreditNumber(number, line.rate, lines.length),
          creditDate: date,
          amount: Number(line.amount.replace(',', '.')),
          taxRate: Number(line.rate.replace(',', '.')),
          taxCode: 'DOMESTIC',
          file: document,
        })
        created.push(note.id)
      }
      await file.mutateAsync({
        transactionId: transaction.id,
        expectedVersion: transaction.version,
        kind: 'bonus',
        creditNoteIds: [...chosen.map((note) => note.id), ...created],
      })
      toast.success(t('bankReconciliation.bonus.done'))
      return true
    } catch (error) {
      toast.error(getErrorMessage(error, t('bankReconciliation.money.failed')))
      return false
    } finally {
      setBusy(false)
    }
  }

  return { book, busy }
}

function BonusForm({ transaction, onDone }: { transaction: BankTransactionItem; onDone: () => void }) {
  const { t } = useTranslation(['finance', 'common'])
  const id = useId()
  const [vendorId, setVendorId] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [number, setNumber] = useState('')
  const [date, setDate] = useState(transaction.booking_date.slice(0, 10))
  const [document, setDocument] = useState<File | null>(null)
  const [lines, setLines] = useState<BonusLine[]>([EMPTY_LINE])
  const open = useVendorCreditNotes({ vendorId, openOnly: true }, Boolean(vendorId))
  const { book, busy } = useBookBonus(transaction)

  const notes = (open.data?.notes ?? []).filter((note) => note.remaining_amount === note.total_amount)
  const chosen = notes.filter((note) => picked.includes(note.id))
  const state = bonusSubmitState({ vendorId, chosen, lines, number, hasDocument: Boolean(document), amount: transaction.amount })
  const reason = state ? t(`finance:bankReconciliation.bonus.reasons.${state}`) : null

  return (
    <div className="space-y-3">
      <p className="text-sm tabular-nums">
        {t('finance:bankReconciliation.bonus.sum', {
          sum: formatCurrency(bonusTotal(chosen, lines)),
          amount: formatCurrency(Number(transaction.amount)),
        })}
      </p>
      <VendorCombobox value={vendorId} onChange={(next) => { setVendorId(next); setPicked([]) }} />
      {vendorId ? (
        <>
          <ExistingNotes
            notes={notes}
            picked={picked}
            onToggle={(noteId) => setPicked((current) => toggleId(current, noteId))}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`${id}-number`}>{t('finance:bankReconciliation.bonus.number')}</Label>
              <Input id={`${id}-number`} className="min-h-11" value={number} onChange={(event) => setNumber(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${id}-date`}>{t('finance:bankReconciliation.bonus.date')}</Label>
              <DateField id={`${id}-date`} value={date} onChange={setDate} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${id}-file`}>{t('finance:bankReconciliation.bonus.document')}</Label>
            <Input
              id={`${id}-file`}
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              className="min-h-11"
              onChange={(event) => setDocument(event.target.files?.[0] ?? null)}
            />
          </div>
          <TaxLines lines={lines} onChange={setLines} />
        </>
      ) : null}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={onDone}>
          {t('common:actions.cancel')}
        </Button>
        <div className="space-y-1">
          <Button
            type="button"
            className="min-h-11 w-full"
            disabled={Boolean(reason) || busy}
            aria-describedby={disabledReasonDescribedBy(`${id}-reason`, reason)}
            onClick={() =>
              void book({ vendorId, chosen, lines, number, date, document: document! }).then((done) => (done ? onDone() : undefined))
            }
          >
            {t('finance:bankReconciliation.bonus.save')}
          </Button>
          <DisabledReason id={`${id}-reason`} reason={reason} />
        </div>
      </DialogFooter>
    </div>
  )
}

/** AUT-2925: a supplier bonus needs its document and the split by tax rate, taken from the document. */
export function BankSupplierBonusDialog({
  transaction,
  open,
  onOpenChange,
}: {
  transaction: BankTransactionItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('finance')
  if (!transaction) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{t('bankReconciliation.bonus.title')}</DialogTitle>
            <InfoHint label={t('bankReconciliation.bonus.title')}>{t('bankReconciliation.bonus.info')}</InfoHint>
          </div>
        </DialogHeader>
        <BonusForm key={transaction.id} transaction={transaction} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
