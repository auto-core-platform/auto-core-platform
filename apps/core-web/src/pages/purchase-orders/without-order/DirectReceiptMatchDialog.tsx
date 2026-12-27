import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DirectReceiptCheck, DirectReceiptOpenLine } from '@/api/direct-receipt'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatDate, formatNumber } from '@/lib/format'
import { defaultChoices, keptOrderCost, reservesForJob, type DraftJob, type DraftLine, type LineChoices } from './direct-receipt-form'
import { formatUnitPrice } from '@/lib/unit-price'

interface MatchDialogProps {
  match: DirectReceiptCheck
  lines: DraftLine[]
  job: DraftJob | null
  isBusy: boolean
  onClose: () => void
  onBook: (choices: LineChoices) => void
}

function PartChoice({
  line,
  options,
  job,
  value,
  onChange,
}: {
  line: DraftLine
  options: DirectReceiptOpenLine[]
  job: DraftJob | null
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  const chosen = options.find((option) => option.purchaseOrderItemId === value)

  const radio = (id: string, text: string) => (
    <label key={id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm">
      <input type="radio" name={`match-${line.catalogItemId}`} checked={value === id} onChange={() => onChange(id)} />
      <span>{text}</span>
    </label>
  )

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{line.name}</legend>
      {options.map((option) =>
        radio(
          option.purchaseOrderItemId,
          [
            t('purchaseOrders.withoutOrder.match.order', {
              number: option.orderNumber,
              qty: formatNumber(option.openQuantity),
            }),
            option.jobOrderNumber
              ? t('purchaseOrders.withoutOrder.match.forJob', { number: option.jobOrderNumber })
              : null,
            option.salesOrderNumber === null
              ? null
              : t('purchaseOrders.withoutOrder.match.forCustomerOrder', { number: option.salesOrderNumber }),
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      )}
      {radio('', t('purchaseOrders.withoutOrder.match.newOrder'))}
      {chosen && keptOrderCost(chosen, line) !== null ? (
        <p className="text-sm text-warning">
          {t('purchaseOrders.withoutOrder.match.orderPrice', { price: formatUnitPrice(keptOrderCost(chosen, line) ?? 0) })}
        </p>
      ) : null}
      {job && chosen && !reservesForJob(chosen, line, job) ? (
        <p className="text-sm text-warning">{t('purchaseOrders.withoutOrder.match.notReserved')}</p>
      ) : null}
    </fieldset>
  )
}

/** Asks before booking: does a part belong to an open order, and was this delivery note booked already. */
export function DirectReceiptMatchDialog({ match, lines, job, isBusy, onClose, onBook }: MatchDialogProps) {
  const { t } = useTranslation('finance')
  const [choices, setChoices] = useState(() => defaultChoices(match.openLines, lines, job))
  const matched = lines.filter((line) => match.openLines.some((open) => open.catalogItemId === line.catalogItemId))

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {t(matched.length > 0 ? 'purchaseOrders.withoutOrder.match.title' : 'purchaseOrders.withoutOrder.match.duplicateTitle')}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {match.duplicate ? (
            <p role="alert" className="text-sm text-warning">
              {t('purchaseOrders.withoutOrder.match.duplicate', {
                number: match.duplicate.orderNumber,
                date: formatDate(match.duplicate.receivedOn),
              })}
            </p>
          ) : null}
          {matched.map((line) => (
            <PartChoice
              key={line.catalogItemId}
              line={line}
              options={match.openLines.filter((open) => open.catalogItemId === line.catalogItemId)}
              job={job}
              value={choices[line.catalogItemId]}
              onChange={(value) => setChoices((current) => ({ ...current, [line.catalogItemId]: value }))}
            />
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} data-action-exempt="ui-state">
            {t('actions.cancel')}
          </Button>
          <Button
            type="button"
            data-action-id={ENTITY_ACTION_IDS.purchaseOrderReceiveWithoutOrder}
            disabled={isBusy}
            onClick={() => onBook(choices)}
          >
            {t('purchaseOrders.withoutOrder.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
