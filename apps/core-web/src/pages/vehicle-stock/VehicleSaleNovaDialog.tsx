import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useNovaCalculate, type NovaCalculateResponse } from '@/api/nova'
import { useVehicleSaleNovaProposal, type SaveVehicleSaleNova, type VehicleSaleNovaProposal } from '@/api/vehicle-sale-nova'
import type { VehicleSaleLine } from '@/api/vehicle-stock'
import { standardNovaRequest } from '@/components/vehicles/nova-transition-rule'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { guardDateSave } from '@/components/ui/date-guard'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { formatIsoDateOnlyLocalized } from '@/lib/format/display'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'
import { VehicleSaleNovaWarnings } from './VehicleSaleNovaWarnings'
import { initialNovaValues, isNovaAmount, novaMissing, toNovaRequest, type NovaFormValues, type NovaMissing } from './vehicle-sale-nova-form'

type FieldsProps = { values: NovaFormValues; onChange: (next: Partial<NovaFormValues>) => void }

function SourceChoice({ values, onChange }: FieldsProps) {
  const { t } = useTranslation('vehicleStock')
  const choices = [
    ['CALCULATOR', t('sale.nova.fromCalculator')],
    ['MANUAL', t('sale.nova.byHand')],
  ] as const
  return (
    <fieldset className="flex flex-wrap gap-4">
      <legend className="sr-only">{t('sale.nova.source')}</legend>
      {choices.map(([source, label]) => (
        <label key={source} className="flex min-h-11 items-center gap-2">
          <input type="radio" name="sale-nova-source" checked={values.source === source} onChange={() => onChange({ source })} />
          <span>{label}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** The amount with what the calculator says about its limits. */
function PreviewResult({ result }: { result: NovaCalculateResponse }) {
  const { t } = useTranslation('vehicles')
  return (
    <>
      <strong role="status">{formatCurrency(result.novaAmountEuro)}</strong>
      <VehicleSaleNovaWarnings warnings={result.warnings} />
      {result.hasScopeLimitations ? <p className="w-full text-warning">{t('novaPreview.scopeLimited')}</p> : null}
      {result.hasUnverifiedRules ? <p className="w-full text-warning">{t('novaPreview.unverifiedRules')}</p> : null}
    </>
  )
}

/** The amount the calculator gives for these values; taking over stores exactly that calculation. */
function CalculatorPreview({ vehicleId, values }: { vehicleId: string; values: NovaFormValues }) {
  const { t } = useTranslation('vehicleStock')
  const { mutate, data, error, isPending, variables } = useNovaCalculate()
  const request = standardNovaRequest(vehicleId, Number(values.netPrice), values.taxDate, values.contractDate)
  const current = JSON.stringify(variables) === JSON.stringify(request)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        data-action-exempt="ui-state"
        className="min-h-11"
        disabled={!isNovaAmount(values.netPrice) || isPending}
        onClick={guardDateSave(() => mutate(request))}
      >
        {t('sale.nova.calculate')}
      </Button>
      {current && data ? <PreviewResult result={data} /> : null}
      {current && error ? (
        <p role="alert" className="text-destructive">
          {getErrorMessage(error, t('apiErrors.nova.calculateFailed', { ns: 'common' }))}
        </p>
      ) : null}
    </div>
  )
}

function CalculatorFields({ values, onChange, vehicleId }: FieldsProps & { vehicleId: string }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="sale-nova-base" className={REQUIRED_LABEL_CLASS}>
          {t('sale.nova.netBase')}
        </Label>
        <NumberField
          id="sale-nova-base"
          className="max-sm:min-h-11"
          kind="amount"
          aria-required
          value={values.netPrice}
          onValueChange={(netPrice) => onChange({ netPrice })}
        />
      </div>
      <label className="grid gap-2">
        <span className={REQUIRED_LABEL_CLASS}>{t('sale.nova.taxDate')}</span>
        <DateField aria-required aria-label={t('sale.nova.taxDate')} value={values.taxDate} onChange={(taxDate) => onChange({ taxDate })} />
      </label>
      <label className="grid gap-2">
        <span>{t('sale.nova.contractDate')}</span>
        <DateField aria-label={t('sale.nova.contractDate')} value={values.contractDate} onChange={(contractDate) => onChange({ contractDate })} />
      </label>
      <CalculatorPreview vehicleId={vehicleId} values={values} />
    </>
  )
}

function ManualFields({ values, onChange }: FieldsProps) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="sale-nova-amount" className={REQUIRED_LABEL_CLASS}>
          {t('sale.nova.amount')}
        </Label>
        <NumberField
          id="sale-nova-amount"
          className="max-sm:min-h-11"
          kind="amount"
          aria-required
          value={values.amount}
          onValueChange={(amount) => onChange({ amount })}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="sale-nova-source-text" className={REQUIRED_LABEL_CLASS}>
          {t('sale.nova.sourceText')}
        </Label>
        <Input
          id="sale-nova-source-text"
          className="max-sm:min-h-11"
          maxLength={120}
          aria-required
          value={values.sourceText}
          onChange={(event) => onChange({ sourceText: event.target.value })}
        />
      </div>
    </>
  )
}

/** The car's NoVA already counts as paid: no hard stop, but it takes a reason. */
function PaidWarning({ values, onChange, paid }: FieldsProps & { paid: NonNullable<VehicleSaleNovaProposal['paid']> }) {
  const { t, i18n } = useTranslation('vehicleStock')
  return (
    <div className="grid gap-2">
      <p role="alert" className="text-warning">
        {t('sale.nova.alreadyPaid', {
          amount: paid.amount === null ? '—' : formatCurrency(paid.amount),
          date: paid.paid_on ? formatIsoDateOnlyLocalized(paid.paid_on, i18n.language) : '—',
        })}
      </p>
      <Label htmlFor="sale-nova-reason" className={REQUIRED_LABEL_CLASS}>
        {t('sale.nova.reason')}
      </Label>
      <Input
        id="sale-nova-reason"
        className="max-sm:min-h-11"
        maxLength={200}
        aria-required
        value={values.paidReason}
        onChange={(event) => onChange({ paidReason: event.target.value })}
      />
    </div>
  )
}

function NovaForm({
  proposal,
  line,
  vehicleId,
  pending,
  onSubmit,
}: {
  proposal: VehicleSaleNovaProposal
  line: VehicleSaleLine | null
  vehicleId: string
  pending: boolean
  onSubmit: (data: SaveVehicleSaleNova) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const [values, setValues] = useState(() => initialNovaValues(proposal, line))
  const change = (next: Partial<NovaFormValues>) => setValues((current) => ({ ...current, ...next }))
  const paid = proposal.paid !== null
  const missing = novaMissing(values, paid)
  const reasons: Record<Exclude<NovaMissing, null>, string> = {
    base: t('sale.nova.missingBase'),
    amount: t('sale.nova.missingAmount'),
    paidReason: t('sale.nova.missingReason'),
  }
  const reason = missing ? reasons[missing] : null
  const submit = guardDateSave((event: FormEvent) => {
    event.preventDefault()
    if (!missing) onSubmit(toNovaRequest(values, paid))
  })
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <SourceChoice values={values} onChange={change} />
      {values.source === 'CALCULATOR' ? (
        <CalculatorFields values={values} onChange={change} vehicleId={vehicleId} />
      ) : (
        <ManualFields values={values} onChange={change} />
      )}
      {proposal.paid ? <PaidWarning values={values} onChange={change} paid={proposal.paid} /> : null}
      <DialogFooter className="flex-col gap-1 sm:flex-col sm:items-end">
        <Button
          type="submit"
          data-action-exempt="ui-state"
          className="max-sm:min-h-11"
          disabled={missing !== null || pending}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        >
          {t('sale.nova.take')}
        </Button>
        <DisabledReason id={reasonId} reason={reason} />
      </DialogFooter>
    </form>
  )
}

/** AUT-4555: takes over the NoVA position from the calculator or a typed amount. */
export function VehicleSaleNovaDialog({
  saleId,
  vehicleId,
  line,
  pending,
  onSubmit,
  onClose,
}: {
  saleId: string
  vehicleId: string
  /** The stored NoVA position, when it is taken over again. */
  line: VehicleSaleLine | null
  pending: boolean
  onSubmit: (data: SaveVehicleSaleNova) => void
  onClose: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const { data, error } = useVehicleSaleNovaProposal(saleId)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto text-sm sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{t('sale.nova.title')}</DialogTitle>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-destructive">
            {getErrorMessage(error, t('sale.nova.loadFailed'))}
          </p>
        ) : null}
        {data ? <NovaForm proposal={data} line={line} vehicleId={vehicleId} pending={pending} onSubmit={onSubmit} /> : null}
      </DialogContent>
    </Dialog>
  )
}
