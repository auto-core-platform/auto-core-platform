import { useId, useMemo, useState, type FormEvent } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { useCorrectVehicleSaleWarranty, type CorrectVehicleSaleWarranty, type VehicleSale } from '@/api/vehicle-stock'
import { AuditHistoryLink } from '@/components/audit/AuditHistoryLink'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehicleSaleCorrectionActions } from '@/features/actions/vehicle-stock-actions'
import { useSiteDay } from '@/hooks/use-site-day'
import { getErrorMessage } from '@/lib/error-utils'
import { storedSaleFormValues } from './vehicle-sale-draft'

const REASON_MAX = 500

type Mode = 'handover' | 'correction'
type Values = ReturnType<typeof initialValues>

/** The stored facts; the handover dialog proposes today. */
function initialValues(sale: VehicleSale, mode: Mode, today: string) {
  const stored = storedSaleFormValues(sale)
  return {
    contractDate: stored.contractDate,
    handoverDate: mode === 'handover' ? today : stored.handoverDate,
    consumer: stored.buyerIsConsumer,
    shortened: stored.shorteningNegotiated,
    reason: '',
  }
}

/** The request of either dialog; recording a handover keeps the stored facts and carries a fixed reason. */
function correctionRequest(t: TFunction<'vehicleStock'>, mode: Mode, values: Values): CorrectVehicleSaleWarranty {
  return {
    reason: mode === 'handover' ? t('sale.correction.handoverReason') : values.reason.trim(),
    contract_concluded_at: values.contractDate || null,
    handed_over_at: values.handoverDate || null,
    buyer_is_consumer: values.consumer,
    gewaehrleistung_shortened_negotiated: values.consumer && values.shortened,
  }
}

/** What the dialog still needs before it can save. */
function blockReason(t: TFunction<'vehicleStock'>, mode: Mode, values: Values) {
  if (!values.contractDate) return t('sale.correction.contractRequired')
  if (mode === 'handover') return values.handoverDate ? null : t('sale.correction.handoverRequired')
  return values.reason.trim() ? null : t('sale.correction.reasonRequired')
}

function RequiredDate({ label, value, onChange }: { label: string; value: string; onChange: (iso: string) => void }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className={REQUIRED_LABEL_CLASS}>{label}</span>
      <DateField aria-label={label} required value={value} onChange={onChange} />
    </label>
  )
}

function CorrectionFields({ values, change }: { values: Values; change: (patch: Partial<Values>) => void }) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  return (
    <>
      <label className="block space-y-1 text-sm">
        <span>{t('sale.handoverDate')}</span>
        <DateField aria-label={t('sale.handoverDate')} value={values.handoverDate} onChange={(handoverDate) => change({ handoverDate })} />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={values.consumer} onChange={(event) => change({ consumer: event.target.checked })} />
        {t('sale.warranty.consumerBuyer')}
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.consumer && values.shortened}
          disabled={!values.consumer}
          onChange={(event) => change({ shortened: event.target.checked })}
        />
        {t('sale.warranty.shorteningNegotiated')}
      </label>
      <div className="space-y-2">
        <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>{t('sale.correction.reason')}</Label>
        <Textarea
          id={reasonId}
          aria-required="true"
          maxLength={REASON_MAX}
          rows={3}
          className="max-sm:min-h-11"
          value={values.reason}
          onChange={(event) => change({ reason: event.target.value })}
        />
      </div>
    </>
  )
}

/** Mounted only while open, so every opening starts from the stored sale. */
function CorrectionDialog({ sale, mode, onClose, onSaved }: { sale: VehicleSale; mode: Mode; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const hintId = useId()
  const today = useSiteDay()
  const [values, setValues] = useState(() => initialValues(sale, mode, today))
  const [error, setError] = useState<string | null>(null)
  const correct = useCorrectVehicleSaleWarranty()
  const change = (patch: Partial<Values>) => {
    setError(null)
    setValues((current) => ({ ...current, ...patch }))
  }
  const blocked = blockReason(t, mode, values)
  // A sale invoiced without a contract date gets it here, or no warranty period could start.
  const askContractDate = mode === 'correction' || !sale.contract_concluded_at

  const submit = async (_event: FormEvent) => {
    if (blocked) return
    try {
      await correct.mutateAsync({ id: sale.id, data: correctionRequest(t, mode, values) })
      toast.success(t('sale.correction.saved'))
      onSaved()
    } catch (failure: unknown) {
      setError(getErrorMessage(failure, t('sale.correction.failed')))
    }
  }

  return (
    <DialogContent data-testid="vehicle-sale-correction-dialog" aria-describedby={undefined}>
      <DialogHeader>
        <DialogTitle>{t(mode === 'handover' ? 'sale.correction.recordHandover' : 'sale.correction.correct')}</DialogTitle>
      </DialogHeader>
      <form noValidate className="space-y-4" onSubmit={guardDateSubmit((event) => void submit(event))}>
        {askContractDate ? (
          <RequiredDate label={t('sale.contractDate')} value={values.contractDate} onChange={(contractDate) => change({ contractDate })} />
        ) : null}
        {mode === 'handover' ? (
          <RequiredDate label={t('sale.handoverDate')} value={values.handoverDate} onChange={(handoverDate) => change({ handoverDate })} />
        ) : (
          <CorrectionFields values={values} change={change} />
        )}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose} data-action-exempt="ui-state">
            {t('sale.correction.cancel')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <SubmitButtonPending
              type="submit"
              pending={correct.isPending}
              label={t('sale.correction.save')}
              className="max-sm:min-h-11"
              disabled={blocked !== null}
              describedBy={disabledReasonDescribedBy(hintId, blocked)}
            />
            <DisabledReason id={hintId} reason={blocked} />
          </div>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

function CorrectionActions({ sale, onCorrected }: { sale: VehicleSale; onCorrected: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const access = useAccess()
  const [mode, setMode] = useState<Mode | null>(null)
  const actions = useMemo(() => createVehicleSaleCorrectionActions(t), [t])
  const record = useMemo(
    () => ({ id: sale.id, isInvoiced: true, handedOver: Boolean(sale.handed_over_at) }),
    [sale.id, sale.handed_over_at],
  )
  const definitions = useMemo(() => [actions.recordHandover, actions.correctWarranty], [actions])
  const context = useMemo(
    () => ({ openHandover: () => setMode('handover'), openCorrection: () => setMode('correction') }),
    [],
  )
  usePublishCurrentRecordActions('vehicle_sale', record, definitions, context, access, t('sale.title'))
  const close = () => setMode(null)

  return (
    <div className="flex flex-wrap gap-2">
      <RegistryActionButton action={actions.recordHandover} record={record} runContext={context} access={access} variant="default" className="min-h-11" />
      <RegistryActionButton action={actions.correctWarranty} record={record} runContext={context} access={access} className="min-h-11" />
      <AuditHistoryLink record="vehicle_sale" id={sale.id} />
      <Dialog open={mode !== null} onOpenChange={close}>
        {mode ? <CorrectionDialog sale={sale} mode={mode} onClose={close} onSaved={onCorrected} /> : null}
      </Dialog>
    </div>
  )
}

/** AUT-3582: after the invoice the sale still takes the handover date and reasoned warranty corrections. */
export function VehicleSaleWarrantyCorrection({ sale, onCorrected }: { sale: VehicleSale | undefined; onCorrected: () => void }) {
  if (sale?.status !== 'INVOICED') return null
  return <CorrectionActions sale={sale} onCorrected={onCorrected} />
}
