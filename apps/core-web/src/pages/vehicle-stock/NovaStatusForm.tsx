import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRecordVehicleNovaStatus, type VehicleNovaEntry } from '@/api/vehicle-nova-status'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehicleNovaSaveAction } from '@/features/actions/vehicle-nova-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { viennaToday } from '@/lib/remaining-days'
import { NOVA_SOURCES, NOVA_STATUSES, emptyNovaForm, novaFormGap, novaPayload, type NovaForm } from './nova-form'

function PaidFields({
  form,
  onChange,
  onDateInvalid,
  onFile,
}: {
  form: NovaForm
  onChange: (patch: Partial<NovaForm>) => void
  onDateInvalid: (invalid: boolean) => void
  onFile: (file: File | null) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('nova.paidOn')} *</span>
        <DateField
          aria-label={t('nova.paidOn')}
          required
          maxDate={viennaToday()}
          value={form.paid_on}
          onChange={(paid_on) => onChange({ paid_on })}
          onInvalidChange={onDateInvalid}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('nova.amount')}</span>
        <NumberField kind="amount" className="max-sm:min-h-11" value={form.amount} onValueChange={(amount) => onChange({ amount })} />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('nova.source')} *</span>
        <select
          className={`${mobileNativeSelectClass} min-h-11 md:min-h-9`}
          aria-required="true"
          value={form.source}
          onChange={(event) => onChange({ source: event.target.value as NovaForm['source'] })}
        >
          {NOVA_SOURCES.map((source) => (
            <option key={source} value={source}>{t(`nova.sources.${source}`)}</option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('nova.document')}</span>
        <Input
          type="file"
          className="max-sm:min-h-11"
          accept="application/pdf,image/jpeg,image/png"
          onChange={(event) => onFile(event.target.files?.[0] ?? null)}
        />
      </label>
    </>
  )
}

/** The inputs that only one status needs: payment details, or the reason for an exemption. */
function StatusFields(props: Parameters<typeof PaidFields>[0]) {
  const { t } = useTranslation('vehicleStock')
  const { form, onChange } = props
  if (form.status === 'PAID') return <PaidFields {...props} />
  if (form.status !== 'EXEMPT') return null
  return (
    <label className="block space-y-1 text-sm">
      <span className="text-muted-foreground">{t('nova.reason')} *</span>
      <Input
        className="max-sm:min-h-11"
        aria-required="true"
        maxLength={500}
        value={form.reason}
        onChange={(event) => onChange({ reason: event.target.value })}
      />
    </label>
  )
}

export function NovaStatusForm({
  vehicleId,
  current,
  onDone,
}: {
  vehicleId: string
  current: VehicleNovaEntry['status']
  onDone: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const { mutateAsync, isPending } = useRecordVehicleNovaStatus(vehicleId)
  const [form, setForm] = useState<NovaForm>(() => emptyNovaForm(current))
  const [file, setFile] = useState<File | null>(null)
  const [dateInvalid, setDateInvalid] = useState(false)
  const reasonId = useId()
  const gap = novaFormGap(form, dateInvalid)
  const reason = gap ? t(`nova.gap.${gap}`) : null

  const save = useCallback(async () => {
    try {
      await mutateAsync({ values: novaPayload(form), file: form.status === 'PAID' ? file : null })
      toast.success(t('nova.saved'))
      onDone()
    } catch (error) {
      toast.error(getErrorMessage(error, t('nova.saveFailed')))
    }
  }, [file, form, mutateAsync, onDone, t])

  const action = useMemo(() => createVehicleNovaSaveAction(t), [t])
  const ready = !gap && !isPending
  const record = useMemo(() => ({ id: vehicleId, ready }), [vehicleId, ready])
  const runContext = useMemo(() => ({ save }), [save])
  const definitions = useMemo(() => [action], [action])
  usePublishCurrentRecordActions('vehicle_stock', record, definitions, runContext, access, t('nova.title'))

  return (
    <div className="space-y-3">
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('nova.statusLabel')} *</span>
        <select
          className={`${mobileNativeSelectClass} min-h-11 md:min-h-9`}
          aria-required="true"
          value={form.status}
          onChange={(event) => {
            setDateInvalid(false)
            setFile(null)
            setForm(emptyNovaForm(event.target.value as NovaForm['status']))
          }}
        >
          {NOVA_STATUSES.map((status) => (
            <option key={status} value={status}>{t(`nova.status.${status}`)}</option>
          ))}
        </select>
      </label>
      <StatusFields
        form={form}
        onChange={(patch) => setForm((previous) => ({ ...previous, ...patch }))}
        onDateInvalid={setDateInvalid}
        onFile={setFile}
      />
      <div className="flex flex-wrap items-start gap-2">
        <div className="space-y-1">
          <RegistryActionButton
            action={action}
            record={record}
            runContext={runContext}
            access={access}
            showIcon={false}
            variant="default"
            className="max-sm:min-h-11"
            whenUnavailable="disable"
            aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          />
          <DisabledReason id={reasonId} reason={reason} />
        </div>
        <Button type="button" variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={onDone}>
          {t('nova.cancel')}
        </Button>
      </div>
    </div>
  )
}
