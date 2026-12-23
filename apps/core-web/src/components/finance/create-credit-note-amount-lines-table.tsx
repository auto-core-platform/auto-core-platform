import { useTranslation } from 'react-i18next'

import { CreditNoteLineQuantityInput } from '@/components/finance/credit-note-line-quantity-input'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { previewRowGross, type AmountCreditLine, type AmountValidation } from '@/lib/credit-note-net-amount'
import { formatCurrency } from '@/lib/utils'

type EditLine = (originalItemId: string, patch: Partial<Pick<AmountCreditLine, 'value' | 'quantity'>>) => void

type CreateCreditNoteAmountLinesTableProps = {
  isCreditContextLoading: boolean
  lines: AmountCreditLine[]
  errors: Map<string, AmountValidation>
  onLineChange: EditLine
}

function AmountRow({
  line,
  error,
  onLineChange,
}: {
  line: AmountCreditLine
  error: AmountValidation | undefined
  onLineChange: EditLine
}) {
  const { t } = useTranslation('finance')
  const inputId = `credit-line-amount-${line.originalItemId}`
  const quantityId = `credit-line-quantity-${line.originalItemId}`
  const errorId = `${inputId}-error`
  const quantityError = Boolean(error) && line.quantity.trim() !== ''
  const amountError = Boolean(error) && !quantityError
  const gross = previewRowGross(line)
  return (
    <TableRow>
      <TableCell>
        {line.description}
        <span className="block text-xs text-muted-foreground sm:hidden">{formatCurrency(Number(line.remainingNet))}</span>
        {error ? (
          <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
            {'params' in error ? t(error.key, error.params) : t(error.key)}
          </p>
        ) : null}
      </TableCell>
      <TableCell className="hidden text-right text-muted-foreground sm:table-cell">
        {formatCurrency(Number(line.remainingNet))}
      </TableCell>
      <TableCell className="text-right">
        <CreditNoteLineQuantityInput
          id={quantityId}
          inputMode="decimal"
          className="ml-auto min-h-11 w-16 text-right"
          description={line.description}
          aria-invalid={quantityError}
          aria-describedby={quantityError ? errorId : undefined}
          value={line.quantity}
          onChange={(event) => onLineChange(line.originalItemId, { quantity: event.target.value })}
        />
      </TableCell>
      <TableCell className="text-right">
        <Input
          id={inputId}
          inputMode="decimal"
          className="ml-auto min-h-11 w-24 text-right"
          aria-label={t('creditNotes.amountInputAria', { description: line.description })}
          aria-invalid={amountError}
          aria-describedby={amountError ? errorId : undefined}
          value={line.value}
          onChange={(event) => onLineChange(line.originalItemId, { value: event.target.value })}
        />
      </TableCell>
      <TableCell className="hidden text-right sm:table-cell">
        {gross === null ? t('placeholders.missing', { ns: 'common' }) : formatCurrency(gross)}
      </TableCell>
    </TableRow>
  )
}

/** Per line either a net price reduction in euros or a returned quantity. */
export function CreateCreditNoteAmountLinesTable({
  isCreditContextLoading,
  lines,
  errors,
  onLineChange,
}: CreateCreditNoteAmountLinesTableProps) {
  const { t } = useTranslation('finance')

  if (isCreditContextLoading) {
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t('creditNotes.createDialog.loadingRemaining')}</span>
        <Skeleton className="h-4 w-full max-w-40" />
      </div>
    )
  }
  if (lines.length === 0) {
    return (
      <Empty className="p-4 md:p-4">
        <EmptyDescription>{t('creditNotes.createDialog.noAmountLines')}</EmptyDescription>
      </Empty>
    )
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('creditNotes.createDialog.lineItem')}</TableHead>
          <TableHead className="hidden text-right sm:table-cell">{t('creditNotes.createDialog.remainingNet')}</TableHead>
          <TableHead className="text-right">{t('creditNotes.createDialog.returnQuantity')}</TableHead>
          <TableHead className="text-right">{t('creditNotes.createDialog.discountAmount')}</TableHead>
          <TableHead className="hidden text-right sm:table-cell">{t('creditNotes.createDialog.lineGross')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <AmountRow key={line.originalItemId} line={line} error={errors.get(line.originalItemId)} onLineChange={onLineChange} />
        ))}
      </TableBody>
    </Table>
  )
}
