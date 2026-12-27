import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreditSupplierReturn, type SupplierReturn } from '@/api/supplier-returns'
import { useVendorCreditNotes } from '@/api/vendor-credit-notes'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { formatCurrency, formatDate } from '@/lib/format'
import { SelectField } from '@/pages/vendors/order-setup/SelectField'
import { ReturnDialog, TextField } from './ReturnDialog'
import { creditBody, creditProblem, creditRow, type CreditDraft } from './return-forms'

/** Links the lines of a supplier credit note to the return lines: expected against credited. */
export function CreditDialog({ record, onClose }: { record: SupplierReturn; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const credit = useCreditSupplierReturn(record.id)
  const { data, isLoading } = useVendorCreditNotes({ vendorId: record.vendorId, pageSize: 50 })
  const lines = record.lines.filter((line) => line.openShippedQuantity > 0)
  const [noteId, setNoteId] = useState('')
  const [draft, setDraft] = useState<CreditDraft>({})
  const patch = (lineId: string, change: Partial<CreditDraft[string]>) =>
    setDraft((current) => ({ ...current, [lineId]: { ...(current[lineId] ?? { amount: '', differenceReason: '' }), ...change } }))
  const problem = creditProblem(noteId, lines, draft)
  return (
    <ReturnDialog
      title={t('supplierReturns.detail.credit')}
      submitLabel={t('supplierReturns.save')}
      reason={problem ? t(`supplierReturns.problems.${problem === 'reason' ? 'difference' : problem}`) : null}
      pending={credit.isPending}
      onSubmit={() => credit.mutateAsync(creditBody(noteId, lines, draft))}
      onClose={onClose}
    >
      <SelectField
        id='credit-note'
        label={t('supplierReturns.credit.note')}
        value={noteId}
        options={[
          { value: '', label: t('supplierReturns.credit.choose') },
          ...(data?.notes ?? []).map((note) => ({
            value: note.id,
            label: `${note.credit_number} · ${formatDate(note.credit_date)} · ${formatCurrency(note.total_amount)}`,
          })),
        ]}
        onChange={setNoteId}
      />
      {!isLoading && data?.notes.length === 0 && <p className='text-sm text-muted-foreground'>{t('supplierReturns.credit.none')}</p>}
      {lines.map((line) => {
        const row = creditRow(line, draft)
        return (
          <div key={line.id} className='space-y-2 rounded-md border p-3'>
            <p className='font-medium'>{line.description}</p>
            <p className='text-sm'>
              {t('supplierReturns.credit.expected', { quantity: line.openShippedQuantity, amount: formatCurrency(row.expected) })}
            </p>
            <div className='space-y-1'>
              <Label htmlFor={`credit-${line.id}`}>{t('supplierReturns.credit.amountNamed', { item: line.description })}</Label>
              <MoneyInput id={`credit-${line.id}`} className='min-h-11' value={row.amount} onValueChange={(amount) => patch(line.id, { amount })} />
            </div>
            {row.difference !== 0 && (
              <>
                <p className='text-sm font-medium' data-testid='credit-difference'>
                  {t('supplierReturns.credit.difference', { amount: formatCurrency(row.difference) })}
                </p>
                <TextField
                  id={`difference-${line.id}`}
                  required
                  label={t('supplierReturns.credit.differenceReason')}
                  value={row.differenceReason}
                  onChange={(differenceReason) => patch(line.id, { differenceReason })}
                />
              </>
            )}
          </div>
        )
      })}
    </ReturnDialog>
  )
}
