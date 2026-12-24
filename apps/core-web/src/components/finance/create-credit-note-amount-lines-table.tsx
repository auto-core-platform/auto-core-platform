import { useTranslation } from 'react-i18next'

import { CreditNoteLineCard, useCreditLineCards } from '@/components/finance/credit-note-line-card'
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
import { cn, formatCurrency } from '@/lib/utils'

type EditLine = (originalItemId: string, patch: Partial<Pick<AmountCreditLine, 'value' | 'quantity'>>) => void

type CreateCreditNoteAmountLinesTableProps = {
  isCreditContextLoading: boolean
  lines: AmountCreditLine[]
  errors: Map<string, AmountValidation>
  onLineChange: EditLine
}

type AmountLineProps = {
  line: AmountCreditLine
  error: AmountValidation | undefined
  onLineChange: EditLine
}

const errorIdOf = (line: AmountCreditLine) => `credit-line-amount-${line.originalItemId}-error`

/** A row has one error; it belongs to the quantity when one is typed, else to the amount. */
const isQuantityError = ({ line, error }: Pick<AmountLineProps, 'line' | 'error'>) =>
  Boolean(error) && line.quantity.trim() !== ''

function ReturnQuantityInput({ line, error, onLineChange, className }: AmountLineProps & { className: string }) {
  const invalid = isQuantityError({ line, error })
  return (
    <CreditNoteLineQuantityInput
      id={`credit-line-quantity-${line.originalItemId}`}
      inputMode="decimal"
      className={cn('min-h-11 text-right', className)}
      description={line.description}
      aria-invalid={invalid}
      aria-describedby={invalid ? errorIdOf(line) : undefined}
      value={line.quantity}
      onChange={(event) => onLineChange(line.originalItemId, { quantity: event.target.value })}
    />
  )
}

function DiscountAmountInput({ line, error, onLineChange, className }: AmountLineProps & { className: string }) {
  const { t } = useTranslation('finance')
  const invalid = Boolean(error) && !isQuantityError({ line, error })
  return (
    <Input
      id={`credit-line-amount-${line.originalItemId}`}
      inputMode="decimal"
      className={cn('min-h-11 text-right', className)}
      aria-label={t('creditNotes.amountInputAria', { description: line.description })}
      aria-invalid={invalid}
      aria-describedby={invalid ? errorIdOf(line) : undefined}
      value={line.value}
      onChange={(event) => onLineChange(line.originalItemId, { value: event.target.value })}
    />
  )
}

function AmountError({ line, error }: Pick<AmountLineProps, 'line' | 'error'>) {
  const { t } = useTranslation('finance')
  if (!error) return null
  return (
    <p id={errorIdOf(line)} role="alert" className="mt-1 text-xs text-destructive">
      {'params' in error ? t(error.key, error.params) : t(error.key)}
    </p>
  )
}

function useRowGross(line: AmountCreditLine) {
  const { t } = useTranslation('finance')
  const gross = previewRowGross(line)
  return gross === null ? t('placeholders.missing', { ns: 'common' }) : formatCurrency(gross)
}

function AmountRow(props: AmountLineProps) {
  const { line, error } = props
  const gross = useRowGross(line)
  return (
    <TableRow>
      <TableCell>
        {line.description}
        <span className="block text-xs text-muted-foreground sm:hidden">{formatCurrency(Number(line.remainingNet))}</span>
        <AmountError line={line} error={error} />
      </TableCell>
      <TableCell className="hidden text-right text-muted-foreground sm:table-cell">
        {formatCurrency(Number(line.remainingNet))}
      </TableCell>
      <TableCell className="text-right">
        <ReturnQuantityInput {...props} className="ml-auto w-16" />
      </TableCell>
      <TableCell className="text-right">
        <DiscountAmountInput {...props} className="ml-auto w-24" />
      </TableCell>
      <TableCell className="hidden text-right sm:table-cell">{gross}</TableCell>
    </TableRow>
  )
}

function AmountCard(props: AmountLineProps) {
  const { line, error } = props
  const { t } = useTranslation('finance')
  const gross = useRowGross(line)
  return (
    <CreditNoteLineCard
      description={line.description}
      details={`${t('creditNotes.createDialog.remainingNet')} ${formatCurrency(Number(line.remainingNet))}`}
      fields={[
        {
          id: `credit-line-quantity-${line.originalItemId}`,
          label: t('creditNotes.createDialog.returnQuantity'),
          input: <ReturnQuantityInput {...props} className="w-full" />,
        },
        {
          id: `credit-line-amount-${line.originalItemId}`,
          label: t('creditNotes.createDialog.discountAmount'),
          input: <DiscountAmountInput {...props} className="w-full" />,
        },
      ]}
      error={<AmountError line={line} error={error} />}
      gross={gross}
    />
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
  const asCards = useCreditLineCards()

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
  if (asCards) {
    return (
      <ul className="space-y-2">
        {lines.map((line) => (
          <AmountCard key={line.originalItemId} line={line} error={errors.get(line.originalItemId)} onLineChange={onLineChange} />
        ))}
      </ul>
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
