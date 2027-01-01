import { useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { SalesOrderItem } from '@/api/types'
import { LineDecimalInput } from '@/components/sales/LineDecimalInput'
import { Checkbox } from '@/components/ui/checkbox'
import { IntegerInput } from '@/components/ui/integer-input'
import { Label } from '@/components/ui/label'
import { parseIntegerInput } from '@/lib/euro-input'
import { formatQuantityLocalized } from '@/lib/format'
import { formatLineDecimal } from '@/lib/line-decimal'
import type { CoreOrder } from './sales-order-core-lines'
import { getLineErrors, type SalesOrderForm } from './sales-order-form'

type Props = {
  form: UseFormReturn<SalesOrderForm>
  index: number
  /** The order as the server has it: which line is a battery or exchange part, and its linked lines. */
  order?: CoreOrder
}

const OPTION = 'flex min-h-11 cursor-pointer items-center gap-2 pr-2'

/** How many old batteries came back, when more than one battery is sold and at least one did. */
function ReturnedCount({ index, quantity, value, onChange }: { index: number; quantity: number; value: number; onChange: (next: number) => void }) {
  const { t } = useTranslation('sales')
  const [state, setState] = useState({ text: String(value), value })
  if (state.value !== value) setState({ text: String(value), value })
  const id = `line-${index}-returned`
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id}>{t('orders.coreLines.returnedCount')}</Label>
      <IntegerInput
        id={id}
        className="h-11 w-20"
        value={state.text}
        onValueChange={(text) => {
          const number = parseIntegerInput(text)
          const valid = number !== null && number >= 1 && number <= quantity
          setState({ text, value: valid ? number : value })
          if (valid) onChange(number)
        }}
      />
    </div>
  )
}

/** DE (BattDG § 19): without an old battery a deposit line is added. */
function BatteryQuestion({ form, index }: { form: Props['form']; index: number }) {
  const { t } = useTranslation('sales')
  const returned = form.watch(`items.${index}.returned_core_quantity`)
  const quantity = Number(form.watch(`items.${index}.quantity`)) || 0
  const answer = returned === undefined ? undefined : returned > 0
  const set = (next: number) => form.setValue(`items.${index}.returned_core_quantity`, next, { shouldDirty: true })
  const options = [
    // With the quantity field empty, "yes" must not store 0, which reads as "no".
    { yes: true, label: t('orders.coreLines.yes'), value: quantity || 1 },
    { yes: false, label: t('orders.coreLines.no'), value: 0 },
  ]
  return (
    <fieldset className="flex flex-wrap items-center gap-x-3">
      <legend className="float-left mr-3 flex min-h-11 items-center font-medium">{t('orders.coreLines.batteryQuestion')}</legend>
      {options.map((option) => (
        <label key={String(option.yes)} className={OPTION}>
          <input
            type="radio"
            name={`line-${index}-battery`}
            className="h-4 w-4"
            checked={answer === option.yes}
            onChange={() => set(option.value)}
          />
          {option.label}
        </label>
      ))}
      {answer && quantity > 1 ? <ReturnedCount index={index} quantity={quantity} value={Math.min(returned ?? 0, quantity)} onChange={set} /> : null}
    </fieldset>
  )
}

/** AT: a deposit is voluntary and typed by hand. */
function DepositAmount({ form, index }: { form: Props['form']; index: number }) {
  const { t } = useTranslation('sales')
  const id = `line-${index}-deposit`
  const error = getLineErrors(form.watch(`items.${index}`)).deposit
  return (
    <div className="flex flex-wrap items-center gap-2 py-1">
      <Label htmlFor={id}>{t('orders.coreLines.depositAmount')}</Label>
      <div>
        <LineDecimalInput
          id={id}
          kind="price"
          optional
          className="h-11 w-28"
          value={form.watch(`items.${index}.deposit_unit_net`) ?? ''}
          onValueChange={(value) => form.setValue(`items.${index}.deposit_unit_net`, value, { shouldDirty: true })}
          error={error ? t(`orders.create.errors.${error}`) : null}
        />
      </div>
    </div>
  )
}

/** The proposed core charge goes when the old part is handed over at once. */
function CoreChargeToggle({ form, index }: { form: Props['form']; index: number }) {
  const { t } = useTranslation('sales')
  const id = `line-${index}-old-part`
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={form.watch(`items.${index}.core_charge_removed`) === true}
        onCheckedChange={(checked) => form.setValue(`items.${index}.core_charge_removed`, checked === true, { shouldDirty: true })}
      />
      <Label htmlFor={id} className="flex min-h-11 cursor-pointer items-center">
        {t('orders.coreLines.oldPartAtOnce')}
      </Label>
    </div>
  )
}

function LinkedLine({ line }: { line: SalesOrderItem }) {
  const { t, i18n } = useTranslation('sales')
  return (
    <li className="flex justify-between gap-3" data-testid="sales-order-linked-line">
      <span className="min-w-0 break-words">
        {t('orders.coreLines.linkedLine', {
          description: line.description,
          quantity: formatQuantityLocalized(line.quantity, i18n.language),
          price: formatLineDecimal('price', Number(line.unit_price)),
        })}
      </span>
      <span className="shrink-0 font-medium">{formatLineDecimal('price', Number(line.total))}</span>
    </li>
  )
}

/** What the part of one line asks for, and the lines that hang on it. */
function coreStateOf(order: CoreOrder | undefined, lineId: string | undefined) {
  const stored = order?.items.find((item) => item.id === lineId)
  if (!order || !stored) return null
  const state = {
    battery: stored.starter_battery ? order.core_line_country : undefined,
    exchange: hasCoreCharge(stored),
    linked: order.items.filter((item) => item.linked_line_id === stored.id),
  }
  return state.battery || state.exchange || state.linked.length > 0 ? state : null
}

const hasCoreCharge = (item: SalesOrderItem) => item.line_kind === 'PART_EXCHANGE' && Number(item.core_charge_unit_net) > 0

/** AUT-4908: below a battery or exchange part: the question, the old part handed over and the linked lines. */
export function SalesOrderCoreLine({ form, index, order }: Props) {
  const state = coreStateOf(order, form.watch(`items.${index}.order_item_id`))
  if (!state) return null
  return (
    <div role="row">
      <div role="cell" className="space-y-1 border-b px-4 pb-2 text-sm line-table:pl-12" data-testid={`sales-order-core-line-${index}`}>
        {state.battery === 'DE' && <BatteryQuestion form={form} index={index} />}
        {state.battery === 'AT' && <DepositAmount form={form} index={index} />}
        {state.exchange && <CoreChargeToggle form={form} index={index} />}
        {state.linked.length > 0 && (
          <ul className="text-muted-foreground">
            {state.linked.map((line) => (
              <LinkedLine key={line.id} line={line} />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
