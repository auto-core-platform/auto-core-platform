import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { SupplierReturn, SupplierReturnLine } from '@/api/supplier-returns'
import { Card, CardContent } from '@/components/ui/card'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createSupplierReturnLineActions } from '@/features/actions/supplier-return-actions'
import { formatCurrency, formatPercent } from '@/lib/format'

/** What happened to the units of a line so far; only the steps that happened. */
function lineFacts(line: SupplierReturnLine) {
  return ([
    ['quantity', line.quantity],
    ['approved', line.approvedQuantity],
    ['held', line.heldQuantity || null],
    ['shipped', line.shippedQuantity || null],
    ['restocked', line.restockedQuantity || null],
    ['scrapped', line.scrappedQuantity || null],
  ] as const).filter(([, value]) => value !== null)
}

export function ReturnLineCard({ line, status, onResolve, onClose }: {
  line: SupplierReturnLine
  status: SupplierReturn['status']
  onResolve: () => void
  onClose: () => void
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = createSupplierReturnLineActions(t)
  const record = { line, status }
  const runContext = { resolve: onResolve, close: onClose }
  return (
    <Card data-testid='return-line'>
      <CardContent className='space-y-2 pt-4 text-sm'>
        <div>
          <p className='font-medium'>{line.description}</p>
          <p className='text-muted-foreground'>{[line.partNumber, t(`supplierReturns.reasons.${line.reason}`)].filter(Boolean).join(' · ')}</p>
        </div>
        <dl className='flex flex-wrap gap-x-4 gap-y-1'>
          {lineFacts(line).map(([key, value]) => (
            <div key={key} className='flex gap-1'>
              <dt className='text-muted-foreground'>{t(`supplierReturns.line.${key}`)}</dt>
              <dd className='font-medium'>{value}</dd>
            </div>
          ))}
        </dl>
        {line.expectedAmount !== null && (
          <p>
            {t('supplierReturns.line.expected', { amount: formatCurrency(line.expectedAmount) })}
            {line.deductionPercent > 0 && ` · ${t('supplierReturns.line.deduction', { percent: formatPercent(line.deductionPercent) })}`}
          </p>
        )}
        {line.credits.map((credit) => (
          <p key={credit.creditNumber}>
            {t('supplierReturns.line.credited', {
              number: credit.creditNumber,
              expected: formatCurrency(credit.expectedAmount),
              credited: formatCurrency(credit.creditedAmount),
              difference: formatCurrency(Math.round((credit.expectedAmount - credit.creditedAmount) * 100) / 100),
            })}
            {credit.differenceReason && ` · ${credit.differenceReason}`}
          </p>
        ))}
        {line.refusalReason && <p>{t('supplierReturns.line.refused', { reason: line.refusalReason })}</p>}
        {line.closedReason && <p>{t('supplierReturns.line.closed', { reason: line.closedReason })}</p>}
        <div className='flex flex-wrap gap-2'>
          <RegistryActionButton action={actions.resolve} record={record} runContext={runContext} access={access} className='min-h-11' />
          <RegistryActionButton action={actions.close} record={record} runContext={runContext} access={access} className='min-h-11' />
        </div>
      </CardContent>
    </Card>
  )
}
