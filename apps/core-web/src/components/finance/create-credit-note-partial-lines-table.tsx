import { useTranslation } from 'react-i18next'

import { CreditNoteLineQuantityInput } from '@/components/finance/credit-note-line-quantity-input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { previewLineGross } from '@/lib/credit-note-amounts'
import { formatCurrency } from '@/lib/utils'
import { formatQuantity } from '@/lib/format'
import type { CreditQuantityValidation } from '@/lib/credit-note-quantity'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'

export type CreateCreditNotePartialLine = {
  originalItemId: string
  description: string
  remainingQuantity: string
  quantity: string
  unitPrice: string
  remainingGross: string
  remainingNet?: string
  remainingTax?: string
  originalQuantity?: string
  originalNet?: string
  originalTax?: string
}

type CreateCreditNotePartialLinesTableProps = {
  isCreditContextLoading: boolean
  partialLines: CreateCreditNotePartialLine[]
  partialLineErrors: Map<string, CreditQuantityValidation>
  onPartialLinesChange: (
    updater: (current: CreateCreditNotePartialLine[]) => CreateCreditNotePartialLine[],
  ) => void
}

export function CreateCreditNotePartialLinesTable({
  isCreditContextLoading,
  partialLines,
  partialLineErrors,
  onPartialLinesChange,
}: CreateCreditNotePartialLinesTableProps) {
  const { t } = useTranslation('finance')

  return (
    <div className="space-y-2">
      <Label>{t('creditNotes.createDialog.creditedQuantities')}</Label>
      {isCreditContextLoading ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">{t('creditNotes.createDialog.loadingRemaining')}</span>
          <Skeleton className="h-4 w-full max-w-40" />
        </div>
      ) : partialLines.length === 0 ? (
        <Empty className="p-4 md:p-4">
          <EmptyDescription>{t('creditNotes.createDialog.noPartialLines')}</EmptyDescription>
        </Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.description')}</TableHead>
              <TableHead className="text-right">{t('columns.remaining')}</TableHead>
              <TableHead className="text-right">{t('columns.unitPrice')}</TableHead>
              <TableHead className="text-right">{t('columns.creditQty')}</TableHead>
              <TableHead className="text-right">{t('creditNotes.createDialog.lineGross')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {partialLines.map((line) => {
              const lineError = partialLineErrors.get(line.originalItemId)
              return (
                <TableRow key={line.originalItemId}>
                  <TableCell>
                    {line.description}
                    {Number(line.remainingNet) < 0 ? (
                      <span className="block text-xs text-muted-foreground" data-testid="credit-negative-line">
                        {t('creditNotes.createDialog.negativeLine')}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {formatQuantity(line.remainingQuantity)}
                  </TableCell>
                  <TableCell className="text-right">
                    {formatCurrency(Number(line.unitPrice))}
                  </TableCell>
                  <TableCell className="text-right">
                    <CreditNoteLineQuantityInput
                      className="ml-auto max-w-[120px] text-right"
                      description={line.description}
                      value={line.quantity}
                      id={`credit-line-quantity-${line.originalItemId}`}
                      aria-invalid={Boolean(lineError)}
                      aria-describedby={
                        lineError ? `credit-line-quantity-${line.originalItemId}-error` : undefined
                      }
                      onChange={(event) => {
                        const nextQuantity = event.target.value
                        onPartialLinesChange((current) =>
                          current.map((entry) =>
                            entry.originalItemId === line.originalItemId
                              ? { ...entry, quantity: nextQuantity }
                              : entry,
                          ),
                        )
                      }}
                    />
                    {lineError ? (
                      <p
                        id={`credit-line-quantity-${line.originalItemId}-error`}
                        role="alert"
                        className="mt-1 text-xs text-destructive"
                      >
                        {'params' in lineError ? t(lineError.key, lineError.params) : t(lineError.key)}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right">
                    {!lineError
                      ? formatCurrency(
                          previewLineGross(line.quantity, line),
                        )
                      : t('placeholders.missing', { ns: 'common' })}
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
