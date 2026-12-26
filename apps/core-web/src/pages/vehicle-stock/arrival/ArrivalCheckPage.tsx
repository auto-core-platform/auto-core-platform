import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useArrivalCandidates, type ArrivalCandidate } from '@/api/vehicle-arrival'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { createArrivalSaveActions } from '@/features/actions/vehicle-arrival-actions'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ArrivalFindingFields } from './ArrivalFindingFields'
import { ArrivalVehiclePicker } from './ArrivalVehiclePicker'
import { DriverSignature, type DriverSignatureHandle } from './DriverSignature'
import {
  buildAllOkInput,
  buildArrivalInput,
  emptyArrivalForm,
  hasInvalidNumber,
  hasPendingPhoto,
  hasDamageWithoutPlace,
  photoCount,
} from './arrival-form'
import { useArrivalSend } from './use-arrival-send'
import type { ArrivalForm } from './arrival-form'

/** The save button that is on screen; the same definition runs from the button and from Cmd+K. */
function useSaveButton(
  actions: ReturnType<typeof createArrivalSaveActions>,
  access: ReturnType<typeof useActionAccess>,
  saving: boolean,
  photoPending: boolean,
  save: () => void,
  withFindings: boolean,
) {
  const record = useMemo(() => ({ saving, photoPending }), [saving, photoPending])
  const definitions = useMemo(() => [withFindings ? actions.save : actions.saveOk], [actions, withFindings])
  const context = useMemo(() => ({ save }), [save])
  usePublishPageActions(definitions, record, context, access)
  return { record, context }
}

/** State of one car's check and how it is saved. */
function useArrivalCheckForm({ vehicle, onDone }: { vehicle: ArrivalCandidate; onDone: () => void }) {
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
  const { send, discard, unsent, error, saving } = useArrivalSend(onSaved, t('arrival.saveFailed'))

  const edit = (update: (current: ArrivalForm) => ArrivalForm) => {
    discard()
    setForm(update)
  }
  const saveAllOk = useCallback(() => void send(buildAllOkInput(vehicle, requestId)), [send, vehicle, requestId])
  const saveFindings = useCallback(() => {
    const missingPlace = hasDamageWithoutPlace(form)
    setPlaceMissing(missingPlace)
    if (missingPlace || hasInvalidNumber(form) || hasPendingPhoto(form)) return
    void (async () => {
      await send(buildArrivalInput(form, vehicle.id, requestId, await signature.current?.toDataUrl()))
    })()
  }, [form, send, vehicle.id, requestId])

  const save = useSaveButton(actions, access, saving, hasPendingPhoto(form), withFindings ? saveFindings : saveAllOk, withFindings)
  return { t, access, actions, form, edit, withFindings, setWithFindings, placeMissing, signature, discard, unsent, error, saving, ...save }
}

function ArrivalCheckForm({ vehicle, onDone }: { vehicle: ArrivalCandidate; onDone: () => void }) {
  const { t, access, actions, form, edit, withFindings, setWithFindings, placeMissing, signature, discard, unsent, error, saving, record, context } = useArrivalCheckForm({ vehicle, onDone })
  const photoReason = record.photoPending ? t('arrival.photoPending') : null
  return (
    <section>
      {/* While a send runs, an edit would be lost when the answer closes the form. */}
      <fieldset disabled={saving} className="min-w-0 space-y-4 disabled:pointer-events-none">
        <div>
          <p className="font-medium">{`${vehicle.make} ${vehicle.model}`}</p>
          <p className="text-sm text-muted-foreground">{vehicle.vin ?? vehicle.plate}</p>
        </div>
        {!withFindings && (
          <>
            <RegistryActionButton
              action={actions.saveOk}
              record={record}
              runContext={context}
              access={access}
              variant="default"
              className="min-h-12 w-full text-base"
            />
            <Button
              type="button"
              variant="outline"
              className="min-h-12 w-full"
              data-action-exempt="ui-state"
              onClick={() => {
                discard()
                setWithFindings(true)
              }}
            >
              {t('arrival.withFindings')}
            </Button>
          </>
        )}
        {withFindings && (
          <>
            <ArrivalFindingFields vehicle={vehicle} form={form} onChange={edit} />
            <DriverSignature handleRef={signature} onEdit={discard} />
            {placeMissing && (
              <p role="alert" className="text-sm text-destructive">
                {t('arrival.placeMissing')}
              </p>
            )}
            <RegistryActionButton
              action={actions.save}
              record={record}
              runContext={context}
              access={access}
              variant="default"
              className="min-h-12 w-full"
              aria-describedby={disabledReasonDescribedBy('arrival-save-reason', photoReason)}
            />
            <DisabledReason id="arrival-save-reason" reason={photoReason} />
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
      </fieldset>
    </section>
  )
}

/** `?vin=` opens the check of that car at once (link from the stock detail). */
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
