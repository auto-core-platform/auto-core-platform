import { useTranslation } from 'react-i18next'

import { CreditNoteLineCard, useCreditLineCards } from '@/components/finance/credit-note-line-card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  previewAmountGross,
  resolveNetAmount,
  type AmountCreditLine,
  type AmountCreditUnit,
  type AmountValidation,
} from '@/lib/credit-note-net-amount'
import { cn, formatCurrency } from '@/lib/utils'

type CreateCreditNoteAmountLinesTableProps = {
  isCreditContextLoading: boolean
  lines: AmountCreditLine[]
  unit: AmountCreditUnit
  errors: Map<string, AmountValidation>
  onUnitChange: (unit: AmountCreditUnit) => void
  onLinesChange: (updater: (current: AmountCreditLine[]) => AmountCreditLine[]) => void
}

function previewCell(line: AmountCreditLine, unit: AmountCreditUnit, hasError: boolean, missing: string) {
  const net = line.value.trim() && !hasError ? resolveNetAmount(line.value, unit, line.remainingNet) : null
  return net === null ? missing : formatCurrency(previewAmountGross(line, net))
}

/** Price reduction (Kulanz) per invoice line: a net amount in euros or a percentage of the remaining net. */
export function CreateCreditNoteAmountLinesTable({
  isCreditContextLoading,
  lines,
  unit,
  errors,
  onUnitChange,
  onLinesChange,
}: CreateCreditNoteAmountLinesTableProps) {
  const { t } = useTranslation('finance')
  const asCards = useCreditLineCards()
  const amountLabel =
    unit === 'PERCENT'
      ? t('creditNotes.createDialog.discountPercent')
      : t('creditNotes.createDialog.discountAmount')

  const amountField = (line: AmountCreditLine, className?: string) => {
    const error = errors.get(line.originalItemId)
    const inputId = `credit-line-amount-${line.originalItemId}`
    return (
      <>
        <Input
          id={inputId}
          inputMode="decimal"
          className={cn('min-h-11 text-right', className)}
          aria-label={t('creditNotes.amountInputAria', { description: line.description })}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${inputId}-error` : undefined}
          value={line.value}
          onChange={(event) => {
            const next = event.target.value
            onLinesChange((current) =>
              current.map((entry) =>
                entry.originalItemId === line.originalItemId ? { ...entry, value: next } : entry,
              ),
            )
          }}
        />
        {error ? (
          <p id={`${inputId}-error`} role="alert" className="mt-1 text-xs text-destructive">
            {'params' in error ? t(error.key, error.params) : t(error.key)}
          </p>
        ) : null}
      </>
    )
  }
  const lineGross = (line: AmountCreditLine) =>
    previewCell(line, unit, errors.has(line.originalItemId), t('placeholders.missing', { ns: 'common' }))

  return (
    <div className="space-y-2">
      <Label htmlFor="credit-amount-unit">{t('creditNotes.createDialog.amountUnit')}</Label>
      <Select value={unit} onValueChange={(value: AmountCreditUnit) => onUnitChange(value)}>
        <SelectTrigger id="credit-amount-unit">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="EUR">{t('creditNotes.createDialog.unitEur')}</SelectItem>
          <SelectItem value="PERCENT">{t('creditNotes.createDialog.unitPercent')}</SelectItem>
        </SelectContent>
      </Select>
      {isCreditContextLoading ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">{t('creditNotes.createDialog.loadingRemaining')}</span>
          <Skeleton className="h-4 w-full max-w-40" />
        </div>
      ) : lines.length === 0 ? (
        <Empty className="p-4 md:p-4">
          <EmptyDescription>{t('creditNotes.createDialog.noAmountLines')}</EmptyDescription>
        </Empty>
      ) : asCards ? (
        <ul className="space-y-2">
          {lines.map((line) => (
            <CreditNoteLineCard
              key={line.originalItemId}
              description={line.description}
              details={`${t('creditNotes.createDialog.remainingNet')} ${formatCurrency(Number(line.remainingNet))}`}
              fieldId={`credit-line-amount-${line.originalItemId}`}
              fieldLabel={amountLabel}
              field={amountField(line)}
              gross={lineGross(line)}
            />
          ))}
        </ul>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('creditNotes.createDialog.lineItem')}</TableHead>
              <TableHead className="text-right">{t('creditNotes.createDialog.remainingNet')}</TableHead>
              <TableHead className="text-right">{amountLabel}</TableHead>
              <TableHead className="text-right">{t('creditNotes.createDialog.lineGross')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((line) => (
                <TableRow key={line.originalItemId}>
                  <TableCell>{line.description}</TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {formatCurrency(Number(line.remainingNet))}
                  </TableCell>
                  <TableCell className="text-right">
                    {amountField(line, 'ml-auto max-w-[120px]')}
                  </TableCell>
                  <TableCell className="text-right">{lineGross(line)}</TableCell>
                </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
