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
  /** Margin-scheme invoice: amounts are gross and quantities cannot be split (AUT-2947). */
  gross: boolean
  errors: Map<string, AmountValidation>
  onLineChange: EditLine
}

type AmountLineProps = {
  line: AmountCreditLine
  error: AmountValidation | undefined
  onLineChange: EditLine
  gross: boolean
}

/** Column label keys; on a margin-scheme invoice every amount is gross. */
const NET_LABELS = {
  remaining: 'creditNotes.createDialog.remainingNet',
  discount: 'creditNotes.createDialog.discountAmount',
} as const

const GROSS_LABELS = {
  remaining: 'creditNotes.createDialog.remainingGross',
  discount: 'creditNotes.createDialog.discountAmountGross',
} as const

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
  const { line, error, gross: marginScheme } = props
  const rowGross = useRowGross(line)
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
      {marginScheme ? null : (
        <TableCell className="text-right">
          <ReturnQuantityInput {...props} className="ml-auto w-16" />
        </TableCell>
      )}
      <TableCell className="text-right">
        <DiscountAmountInput {...props} className="ml-auto w-24" />
      </TableCell>
      {marginScheme ? null : <TableCell className="hidden text-right sm:table-cell">{rowGross}</TableCell>}
    </TableRow>
  )
}

function AmountCard(props: AmountLineProps) {
  const { line, error, gross: marginScheme } = props
  const { t } = useTranslation('finance')
  const rowGross = useRowGross(line)
  const labels = marginScheme ? GROSS_LABELS : NET_LABELS
  const quantityField = {
    id: `credit-line-quantity-${line.originalItemId}`,
    label: t('creditNotes.createDialog.returnQuantity'),
    input: <ReturnQuantityInput {...props} className="w-full" />,
  }
  return (
    <CreditNoteLineCard
      description={line.description}
      details={`${t(labels.remaining)} ${formatCurrency(Number(line.remainingNet))}`}
      fields={[
        ...(marginScheme ? [] : [quantityField]),
        {
          id: `credit-line-amount-${line.originalItemId}`,
          label: t(labels.discount),
          input: <DiscountAmountInput {...props} className="w-full" />,
        },
      ]}
      error={<AmountError line={line} error={error} />}
      gross={rowGross}
    />
  )
}

/** Per line either a net price reduction in euros or a returned quantity; margin scheme: gross reduction only. */
export function CreateCreditNoteAmountLinesTable({
  isCreditContextLoading,
  lines,
  gross,
  errors,
  onLineChange,
}: CreateCreditNoteAmountLinesTableProps) {
  const { t } = useTranslation('finance')
  const asCards = useCreditLineCards()
  const labels = gross ? GROSS_LABELS : NET_LABELS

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
          <AmountCard key={line.originalItemId} gross={gross} line={line} error={errors.get(line.originalItemId)} onLineChange={onLineChange} />
        ))}
      </ul>
    )
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('creditNotes.createDialog.lineItem')}</TableHead>
          <TableHead className="hidden text-right sm:table-cell">{t(labels.remaining)}</TableHead>
          {gross ? null : <TableHead className="text-right">{t('creditNotes.createDialog.returnQuantity')}</TableHead>}
          <TableHead className="text-right">{t(labels.discount)}</TableHead>
          {gross ? null : (
            <TableHead className="hidden text-right sm:table-cell">{t('creditNotes.createDialog.lineGross')}</TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <AmountRow key={line.originalItemId} gross={gross} line={line} error={errors.get(line.originalItemId)} onLineChange={onLineChange} />
        ))}
      </TableBody>
    </Table>
  )
}
