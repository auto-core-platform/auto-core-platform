import { useTranslation } from 'react-i18next'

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
import { formatCurrency } from '@/lib/utils'

type CreateCreditNoteAmountLinesTableProps = {
  isCreditContextLoading: boolean
  lines: AmountCreditLine[]
  unit: AmountCreditUnit
  /** Margin-scheme invoice: amounts are gross and no VAT column is shown (AUT-2947). */
  gross: boolean
  errors: Map<string, AmountValidation>
  onUnitChange: (unit: AmountCreditUnit) => void
  onLinesChange: (updater: (current: AmountCreditLine[]) => AmountCreditLine[]) => void
}

function previewCell(line: AmountCreditLine, unit: AmountCreditUnit, hasError: boolean, missing: string) {
  const net = line.value.trim() && !hasError ? resolveNetAmount(line.value, unit, line.remainingNet) : null
  return net === null ? missing : formatCurrency(previewAmountGross(line, net))
}

/** Unit and column label keys; on a margin-scheme invoice every amount is gross. */
const NET_LABELS = {
  unitEur: 'creditNotes.createDialog.unitEur',
  unitPercent: 'creditNotes.createDialog.unitPercent',
  remaining: 'creditNotes.createDialog.remainingNet',
  discount: 'creditNotes.createDialog.discountAmount',
} as const

const GROSS_LABELS = {
  unitEur: 'creditNotes.createDialog.unitEurGross',
  unitPercent: 'creditNotes.createDialog.unitPercentGross',
  remaining: 'creditNotes.createDialog.remainingGross',
  discount: 'creditNotes.createDialog.discountAmountGross',
} as const

/** Price reduction (Kulanz) per invoice line: a net amount in euros or a percentage of the remaining net. */
export function CreateCreditNoteAmountLinesTable({
  isCreditContextLoading,
  lines,
  unit,
  gross,
  errors,
  onUnitChange,
  onLinesChange,
}: CreateCreditNoteAmountLinesTableProps) {
  const { t } = useTranslation('finance')
  const labels = gross ? GROSS_LABELS : NET_LABELS
  const previewClass = gross ? 'hidden' : 'hidden text-right sm:table-cell'

  return (
    <div className="space-y-2">
      <Label htmlFor="credit-amount-unit">{t('creditNotes.createDialog.amountUnit')}</Label>
      <Select value={unit} onValueChange={(value: AmountCreditUnit) => onUnitChange(value)}>
        <SelectTrigger id="credit-amount-unit">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="EUR">{t(labels.unitEur)}</SelectItem>
          <SelectItem value="PERCENT">{t(labels.unitPercent)}</SelectItem>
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
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('creditNotes.createDialog.lineItem')}</TableHead>
              <TableHead className="text-right">{t(labels.remaining)}</TableHead>
              <TableHead className="text-right">
                {unit === 'PERCENT'
                  ? t('creditNotes.createDialog.discountPercent')
                  : t(labels.discount)}
              </TableHead>
              <TableHead className={previewClass}>{t('creditNotes.createDialog.lineGross')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((line) => {
              const error = errors.get(line.originalItemId)
              const inputId = `credit-line-amount-${line.originalItemId}`
              return (
                <TableRow key={line.originalItemId}>
                  <TableCell>{line.description}</TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {formatCurrency(Number(line.remainingNet))}
                  </TableCell>
                  <TableCell className="text-right">
                    <Input
                      id={inputId}
                      inputMode="decimal"
                      className="ml-auto min-h-11 max-w-[120px] text-right"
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
                  </TableCell>
                  <TableCell className={previewClass}>
                    {previewCell(line, unit, Boolean(error), t('placeholders.missing', { ns: 'common' }))}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
