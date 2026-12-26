import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { Customer } from '@/api/types'
import { useSaveVehicleSaleFinancing, type VehicleSaleFinancing } from '@/api/vehicle-sale-financing'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { Button } from '@/components/ui/button'
import { guardDateSubmit, DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import {
  FINANCING_KINDS,
  FINANCING_STATES,
  financingBlocker,
  financingDraft,
  financingInput,
  type FinancingDraft,
} from './vehicle-sale-financing-form'

type Props = {
  saleId: string
  initial: VehicleSaleFinancing | null
  buyer: Customer | null
  price: number
  /** After the invoice the kind, the company and the driver are fixed. */
  invoiced: boolean
  /** Starts with no bank and as requested: the answer to a refusal. */
  otherBank?: boolean
  onClose: () => void
  /** Runs before the save, so that no autosave of the sale is still on its way. */
  beforeSave: () => Promise<unknown>
  onSaved: () => void
}

function initialDraft({ initial, buyer, invoiced, otherBank }: Props): FinancingDraft {
  const draft = financingDraft(initial, buyer)
  if (invoiced && !initial) return { ...draft, kind: 'LOAN' }
  return otherBank ? { ...draft, bankName: '', contractNumber: '', validUntil: '', state: 'REQUESTED' } : draft
}

type FieldProps = { draft: FinancingDraft; change: (patch: Partial<FinancingDraft>) => void }

function TextRow({ label, value, onChange, maxLength, required }: {
  label: string
  value: string
  onChange: (value: string) => void
  maxLength: number
  required?: boolean
}) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>{label}</Label>
      <Input id={id} className="min-h-11" maxLength={maxLength} aria-required={required} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

function DayRow({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <DateField id={id} value={value} onChange={onChange} />
    </div>
  )
}

function CustomerRow({ label, value, onChange, disabled }: { label: string; value: Customer | null; onChange: (value: Customer | null) => void; disabled: boolean }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <span id={id} className={`block text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{label}</span>
      <fieldset disabled={disabled} className="contents">
        <CustomerSearch value={value} onChange={onChange} labelledBy={id} />
      </fieldset>
    </div>
  )
}

function ChoiceRow<T extends string>({ label, value, options, onChange, format, disabled }: {
  label: string
  value: T
  options: readonly T[]
  onChange: (value: T) => void
  format: (option: T) => string
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={(next) => onChange(next as T)} disabled={disabled}>
        <SelectTrigger id={id} className="min-h-11 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>{format(option)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function LoanFields({ draft, change }: FieldProps) {
  const { t } = useTranslation('vehicleStock')
  const amountId = useId()
  return (
    <>
      <TextRow required maxLength={120} label={t('sale.financing.bank')} value={draft.bankName} onChange={(bankName) => change({ bankName })} />
      <div className="space-y-1">
        <Label htmlFor={amountId} className={REQUIRED_LABEL_CLASS}>{t('sale.financing.amount')}</Label>
        <NumberField id={amountId} kind="amount" className="min-h-11" aria-required value={draft.amount} onValueChange={(amount) => change({ amount })} />
      </div>
    </>
  )
}

function LeasingFields({ draft, change, invoiced }: FieldProps & { invoiced: boolean }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <CustomerRow label={t('sale.financing.company')} value={draft.company} disabled={invoiced} onChange={(company) => change({ company })} />
      <CustomerRow label={t('sale.financing.driver')} value={draft.driver} disabled={invoiced} onChange={(driver) => change({ driver })} />
      <DayRow label={t('sale.financing.contractEndsOn')} value={draft.endsOn} onChange={(endsOn) => change({ endsOn })} />
    </>
  )
}

function FinancingForm(props: Props) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const [draft, setDraft] = useState(() => initialDraft(props))
  const change = (patch: Partial<FinancingDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const save = useSaveVehicleSaleFinancing(props.saleId)
  const blocker = financingBlocker(draft, props.price)
  const reason = blocker ? t(`sale.financing.blocked.${blocker}`) : null

  const submit = async () => {
    if (blocker) return
    try {
      await props.beforeSave()
      await save.mutateAsync(financingInput(draft))
    } catch (error) {
      toast.error(getErrorMessage(error, t('sale.financing.failed')))
      return
    }
    props.onSaved()
  }

  return (
    <form className="space-y-3" onSubmit={guardDateSubmit(submit)} noValidate>
      <ChoiceRow
        label={t('sale.financing.kindLabel')}
        value={draft.kind}
        options={FINANCING_KINDS}
        disabled={props.invoiced}
        format={(kind) => t(`sale.financing.kind.${kind}`)}
        onChange={(kind) => change({ kind })}
      />
      {draft.kind === 'LOAN' ? <LoanFields draft={draft} change={change} /> : <LeasingFields draft={draft} change={change} invoiced={props.invoiced} />}
      <ChoiceRow
        label={t('sale.financing.stateLabel')}
        value={draft.state}
        options={FINANCING_STATES}
        format={(state) => t(`sale.financing.state.${state}`)}
        onChange={(state) => change({ state })}
      />
      <TextRow maxLength={60} label={t('sale.financing.contractNumber')} value={draft.contractNumber} onChange={(contractNumber) => change({ contractNumber })} />
      <DayRow label={t('sale.financing.validUntil')} value={draft.validUntil} onChange={(validUntil) => change({ validUntil })} />
      <DayRow label={t('sale.financing.handoverOn')} value={draft.handoverOn} onChange={(handoverOn) => change({ handoverOn })} />
      <DialogFooter className="gap-2 max-sm:flex-col">
        <Button type="button" variant="outline" className="min-h-11" onClick={props.onClose}>
          {t('sale.financing.back')}
        </Button>
        <div className="flex flex-col gap-1 sm:items-end">
          <Button type="submit" className="min-h-11" disabled={blocker !== null || save.isPending} aria-describedby={disabledReasonDescribedBy(reasonId, reason)}>
            {t('sale.financing.save')}
          </Button>
          <DisabledReason id={reasonId} reason={reason} />
        </div>
      </DialogFooter>
    </form>
  )
}

/** Mounted only while open, so it always starts from the stored sale. */
export function VehicleSaleFinancingDialog(props: Props) {
  const { t } = useTranslation('vehicleStock')
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto max-sm:max-w-[calc(100vw-2rem)]" data-testid="vehicle-sale-financing-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>{t('sale.financing.title')}</DialogTitle>
            <InfoHint label={t('sale.financing.hintLabel')}>{t('sale.financing.invoiceRule')}</InfoHint>
          </div>
        </DialogHeader>
        <FinancingForm {...props} />
      </DialogContent>
    </Dialog>
  )
}
