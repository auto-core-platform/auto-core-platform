import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useArrivalCandidates, type ArrivalCandidate } from '@/api/vehicle-arrival'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { createArrivalSaveActions } from '@/features/actions/vehicle-arrival-actions'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ArrivalFindingFields } from './ArrivalFindingFields'
import { ArrivalVehiclePicker } from './ArrivalVehiclePicker'
import { DriverSignature, type DriverSignatureHandle } from './DriverSignature'
import {
  buildAllOkInput,
  buildArrivalInput,
  emptyArrivalForm,
  hasDamageWithoutPlace,
  photoCount,
} from './arrival-form'
import { useArrivalSend } from './use-arrival-send'

function ArrivalCheckForm({ vehicle, onDone }: { vehicle: ArrivalCandidate; onDone: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const [requestId] = useState(() => crypto.randomUUID())
  const [withFindings, setWithFindings] = useState(false)
  const [form, setForm] = useState(() => emptyArrivalForm(vehicle))
  const [placeMissing, setPlaceMissing] = useState(false)
  const signature = useRef<DriverSignatureHandle>(null)
  const actions = useMemo(() => createArrivalSaveActions(t), [t])
  const onSaved = useCallback(() => {
    toast.success(t('arrival.saved'))
    onDone()
  }, [onDone, t])
  const { send, unsent, error, saving } = useArrivalSend(onSaved, t('arrival.saveFailed'))

  async function saveFindings() {
    const missingPlace = hasDamageWithoutPlace(form)
    setPlaceMissing(missingPlace)
    if (missingPlace) return
    await send(buildArrivalInput(form, vehicle.id, requestId, await signature.current?.toDataUrl()))
  }

  const record = { saving }
  return (
    <section className="space-y-4">
      <div>
        <p className="font-medium">{`${vehicle.make} ${vehicle.model}`}</p>
        <p className="text-sm text-muted-foreground">{vehicle.vin ?? vehicle.plate}</p>
      </div>
      {!withFindings && (
        <>
          <RegistryActionButton
            action={actions.saveOk}
            record={record}
            runContext={{ save: () => void send(buildAllOkInput(vehicle, requestId)) }}
            access={access}
            variant="default"
            className="min-h-12 w-full text-base"
          />
          <Button
            type="button"
            variant="outline"
            className="min-h-12 w-full"
            data-action-exempt="ui-state"
            onClick={() => setWithFindings(true)}
          >
            {t('arrival.withFindings')}
          </Button>
        </>
      )}
      {withFindings && (
        <>
          <ArrivalFindingFields vehicle={vehicle} form={form} onChange={setForm} />
          <DriverSignature handleRef={signature} />
          {placeMissing && (
            <p role="alert" className="text-sm text-destructive">
              {t('arrival.placeMissing')}
            </p>
          )}
          <RegistryActionButton
            action={actions.save}
            record={record}
            runContext={{ save: () => void saveFindings() }}
            access={access}
            variant="default"
            className="min-h-12 w-full"
          />
        </>
      )}
      {unsent && (
        <p role="alert" className="rounded-md border border-destructive p-3 text-destructive">
          {t('arrival.offline', { count: photoCount(unsent) })}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}

/** `?vehicle=` opens the check of that car at once (link from the stock detail). */
function usePresetVehicle(vin: string | null) {
  const { data } = useArrivalCandidates(vin ?? '')
  return vin ? data?.find((vehicle) => vehicle.vin === vin) : undefined
}

export default function ArrivalCheckPage() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const [params, setParams] = useSearchParams()
  const preset = usePresetVehicle(params.get('vin'))
  const [chosen, setChosen] = useState<ArrivalCandidate | null>(null)
  const vehicle = chosen ?? preset
  const done = useCallback(() => {
    setChosen(null)
    setParams({}, { replace: true })
  }, [setParams])

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageHeader title={t('arrival.title')} />
      {vehicle ? (
        <ArrivalCheckForm key={vehicle.id} vehicle={vehicle} onDone={done} />
      ) : (
        <ArrivalVehiclePicker onChoose={setChosen} />
      )}
    </div>
  )
}
