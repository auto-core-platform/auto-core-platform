import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Pencil, Plus } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { useLastKnownOdometer, useUpdateWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CallbackPhonePicks } from '@/components/workshop/CallbackPhonePicks'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  INTAKE_VALUE_LABEL_KEY,
  intakeInputText,
  intakeValueOf,
  intakeValueText,
  isClearable,
  missingReading,
  odometerReference,
  parseIntakeValue,
  type IntakeValue,
  type IntakeValueField,
} from '@/features/workshop/intake-values'
import { formatOdometerKm } from '@/lib/format'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { withFurtherPhones } from '@/lib/phone-digits'
import { FACT_EDIT_BUTTON } from './order-fact-layout'

const INPUT_PROPS: Record<IntakeValueField, React.ComponentProps<'input'>> = {
  callbackPhone: { type: 'tel', maxLength: 40 },
  approvalLimitCents: { inputMode: 'decimal' },
  odometer: { inputMode: 'numeric' },
  fuelLevel: { inputMode: 'numeric' },
  keyTag: { maxLength: 20 },
}

const MISSING_KEYS = {
  odometer: 'orderHeader.intakeValues.missingOdometer',
  fuel: 'orderHeader.intakeValues.missingFuel',
} as const

function ValueDisplay({ field, value, missing }: { field: IntakeValueField; value: IntakeValue; missing: 'odometer' | 'fuel' | null }) {
  const { t } = useTranslation('workshop')
  if (missing) return <span className="text-destructive">{t(MISSING_KEYS[missing])}</span>
  const text = intakeValueText(field, value)
  if (text === null) {
    // AUT-4041: the key tag stands in the facts bar, where an open value says "offen".
    const unset = field === 'keyTag' ? 'orderPage.facts.none' : 'orderHeader.notSet'
    return <span className="font-normal text-muted-foreground">{t(unset)}</span>
  }
  if (field !== 'callbackPhone') return <span>{text}</span>
  return (
    <a className="inline-flex min-h-11 items-center" href={`tel:${text.replace(/[^\d+]/g, '')}`}>
      {text}
    </a>
  )
}

/** Odometer below the last reading: asks once before it sends the confirmation. */
function useLowerOdometerConfirm(order: WorkshopOrder, active: boolean) {
  const last = useLastKnownOdometer(active ? order.vehicle_id : '')
  const [asked, setAsked] = React.useState<number | null>(null)
  const reference = odometerReference(intakeValueOf(order, 'odometer'), last.data?.odometer)

  return {
    reference,
    isAsking: (value: IntakeValue) => asked !== null && value === asked,
    ask: (value: number) => setAsked(value),
    reset: () => setAsked(null),
  }
}

function IntakeValueEditor({ order, field, onDone }: { order: WorkshopOrder; field: IntakeValueField; onDone: () => void }) {
  const { t } = useTranslation('workshop')
  const updateOrder = useUpdateWorkshopOrder()
  const current = intakeValueOf(order, field)
  const [text, setText] = React.useState(() => intakeInputText(field, current))
  const [invalid, setInvalid] = React.useState(false)
  const lower = useLowerOdometerConfirm(order, field === 'odometer')
  const value = parseIntakeValue(field, text)
  const asking = lower.isAsking(value)
  const id = `order-intake-${field}`

  const change = (next: string) => {
    setText(next)
    setInvalid(false)
    lower.reset()
  }

  const save = async (next: IntakeValue) => {
    try {
      await updateOrder.mutateAsync({
        id: order.id,
        [field]: next,
        ...(asking ? { confirmLowerOdometer: true } : {}),
      })
      onDone()
    } catch (error: unknown) {
      if (getErrorCode(error) === 'WORKSHOP_ORDER_ODOMETER_LOWER' && typeof next === 'number') {
        lower.ask(next)
        return
      }
      toast.error(getErrorMessage(error, t('orderHeader.intakeValues.saveFailed')))
    }
  }

  const submit = () => {
    if (value === null) {
      setInvalid(true)
      return
    }
    // 0 km is confirmed too (AUT-3912): it would count as the last reading from now on.
    if (field === 'odometer' && !asking && (Number(value) === 0 || Number(value) < lower.reference)) {
      lower.ask(Number(value))
      return
    }
    void save(value)
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
        if (submitter?.value === 'clear') void save(null)
        else submit()
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={id}>{t(INTAKE_VALUE_LABEL_KEY[field])}</Label>
        <Input
          id={id}
          {...INPUT_PROPS[field]}
          className="min-h-11"
          autoComplete="off"
          value={text}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(event) => change(event.target.value)}
        />
        {invalid ? (
          <span id={`${id}-error`} className="text-xs text-destructive">
            {t('orderHeader.intakeValues.invalid')}
          </span>
        ) : null}
        {field === 'callbackPhone' ? (
          <CallbackPhonePicks
            phones={withFurtherPhones(order.customer?.phone, order.customer?.further_phones)}
            onPick={change}
          />
        ) : null}
        {asking ? (
          <p role="alert" className="text-xs text-destructive">
            {value === 0
              ? t('orderIntake.odometerZero')
              : t('orderHeader.intakeValues.lower', { reading: formatOdometerKm(lower.reference) })}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {isClearable(field) && current !== null ? (
          <Button type="submit" value="clear" variant="outline" className="min-h-11" disabled={updateOrder.isPending}>
            {t('orderHeader.intakeValues.clear')}
          </Button>
        ) : null}
        <Button type="submit" className="min-h-11" disabled={updateOrder.isPending}>
          {t(asking ? 'orderHeader.intakeValues.saveAnyway' : 'orderHeader.intakeValues.save')}
        </Button>
      </div>
    </form>
  )
}

function valueActionKey(current: IntakeValue, missing: boolean) {
  if (missing) return 'orderHeader.intakeValues.addLater'
  return current === null ? 'orderHeader.intakeValues.add' : 'orderHeader.intakeValues.edit'
}

/** One intake value of the order with "Ändern" or, while it is not set, "Hinzufügen". Its label stands beside it. */
export function OrderIntakeValueField({ order, field, canEdit: openForEdit }: { order: WorkshopOrder; field: IntakeValueField; canEdit: boolean }) {
  const { t } = useTranslation('workshop')
  const mayUpdate = canUpdateWorkshopOrder(useAccess())
  const [open, setOpen] = React.useState(false)
  const current = intakeValueOf(order, field)
  const missing = missingReading(order, field)
  const action = t(valueActionKey(current, missing !== null))
  const Icon = current === null ? Plus : Pencil

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-1">
        <div className="flex items-center font-medium" data-testid={`order-intake-value-${field}`}>
          <ValueDisplay field={field} value={current} missing={missing} />
        </div>
        {openForEdit && mayUpdate ? (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={FACT_EDIT_BUTTON}
                aria-label={`${t(INTAKE_VALUE_LABEL_KEY[field])}: ${action}`}
                data-testid={`order-intake-edit-${field}`}
              >
                <Icon className="size-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72" data-testid="order-intake-editor">
              <IntakeValueEditor order={order} field={field} onDone={() => setOpen(false)} />
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
    </div>
  )
}
