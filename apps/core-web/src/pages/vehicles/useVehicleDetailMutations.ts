import { useState } from 'react'
import type { HolderChangeImpact } from './ChangeCustomerDialog'
import { isFirstHolder } from './hand-over-parties'
import { useHandOver } from './use-hand-over'
import { useVehicleHandOver } from './useTyreSetTransfer'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateVehicle, useVehicleParties, type VehiclePartyResponse } from '@/api/vehicles'
import type { Customer } from '@/api/types'
import { isVehicleUpdateOptimisticEligible } from '@/features/interaction/customer-vehicle-update-eligibility'
import { useOptimisticFieldSave } from '@/features/interaction/use-optimistic-field-save'
import { isVinShownAtField } from '@/components/vehicles/vehicle-vin-duplicate'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import type { VehicleRegulatoryValues } from '@/components/vehicles/VehicleRegulatorySection'
import type { VehicleTechnicalPatch } from './VehicleTechnicalSection'
import { getCustomerName, getOpenOrdersForHolderChange, type VehicleDetailResponse } from './vehicle-detail-model'
import { handOverDayErrorKey, replacesHolderToday, todayIsoDay, type HandOverDayErrorKey, validateHandOverDay } from './vehicle-owner-handover'
import { findActiveOwner, formatPartyCustomerName } from './vehicle-party-model'

export type EditableVehicleField = 'make' | 'model' | 'year' | 'engine_code' | 'vin' | 'plate'

/** Inline field saves of the vehicle card: toast on success, toast and rethrow on failure. */
export function useVehicleFieldSaves(vehicleId: string) {
  const { t } = useTranslation('vehicles')
  const updateVehicle = useUpdateVehicle()

  const savePatch = async (data: Partial<VehicleRegulatoryValues> | VehicleTechnicalPatch | { pickerl_annual: boolean } | Record<string, string | number>) => {
    try {
      await updateVehicle.mutateAsync({ id: vehicleId, data })
      toast.success(t('detail.updated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('detail.updateFailed')))
      throw error
    }
  }

  const toPatch = (field: EditableVehicleField, value: string) => ({ [field]: field === 'year' ? Number(value) : value })
  const fieldSave = useOptimisticFieldSave<EditableVehicleField, string>({
    save: (field, value) => updateVehicle.mutateAsync({ id: vehicleId, data: toPatch(field, value) }),
    isOptimistic: (field, value) => isVehicleUpdateOptimisticEligible({ data: toPatch(field, value) }),
    successMessage: t('detail.updated'),
    failureMessage: t('detail.updateFailed'),
    describeError: getErrorMessage,
    // A taken or invalid VIN is named at the FIN field itself.
    isShownAtField: (error, field) => field === 'vin' && isVinShownAtField(error),
  })

  const saveVehicleField = async (field: EditableVehicleField, nextValue: string) => {
    if (field === 'year') {
      const parsedYear = Number(nextValue)
      if (!Number.isInteger(parsedYear) || parsedYear < 1900 || parsedYear > 2100) {
        toast.error(t('detail.invalidYear'))
        throw new Error('Invalid year')
      }
    }
    return fieldSave.saveField(field, nextValue)
  }

  return { saveRegulatoryField: savePatch, saveVehicleField, failures: fieldSave.failures, retry: fieldSave.retry, dismiss: fieldSave.dismiss }
}

function handOverDayErrorText(t: TFunction<'vehicles'>, key: HandOverDayErrorKey, ownerStart: string | null): string {
  if (key === 'dateRequired') return t('detail.changeCustomerDialog.dateRequired')
  if (key === 'dateInFuture') return t('detail.changeCustomerDialog.dateInFuture')
  if (!ownerStart) return t('detail.changeCustomerDialog.dateBeforeOwnerStartNoDate')
  const date = formatIsoDateOnly(ownerStart)
  if (key === 'dateOnlyToday') return t('detail.changeCustomerDialog.dateOnlyToday', { date })
  return t('detail.changeCustomerDialog.dateBeforeOwnerStart', { date })
}

/** What changing the holder of this car affects: what ends with it, and the open orders of the previous holder. */
function holderChangeImpact(
  vehicle: VehicleDetailResponse,
  vehicleParties: VehiclePartyResponse[] | undefined,
  handOver: Pick<HolderChangeImpact, 'ending' | 'keepIds' | 'onKeepChange'>,
): HolderChangeImpact {
  return {
    ...handOver,
    ending: isFirstHolder(vehicle, vehicleParties) ? [] : handOver.ending,
    openOrders: getOpenOrdersForHolderChange(vehicle),
    holderName: vehicle.customer ? getCustomerName(vehicle.customer) : '',
  }
}

/** State and save flow of the owner hand-over dialog; closes only on success; saving is blocked while the holder is unchanged. */
export function useChangeCustomer(vehicle: VehicleDetailResponse) {
  const { t } = useTranslation('vehicles')
  const vehicleHandOver = useVehicleHandOver(vehicle)
  const parties = useVehicleParties(vehicle.id).data?.data
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<Customer | null>(null)
  const [validFrom, setValidFrom] = useState('')
  const [dateError, setDateError] = useState<string | null>(null)

  const owner = findActiveOwner(parties)
  const ownerStart = owner?.valid_from ?? null

  const openDialog = () => {
    setSelected(vehicle.customer ?? null)
    setValidFrom(todayIsoDay())
    setDateError(null)
    resetKeep()
    setOpen(true)
  }

  const changeValidFrom = (value: string) => {
    setValidFrom(value)
    setDateError(null)
  }

  const unchanged = (selected?.id ?? null) === (vehicle.customer?.id ?? null)
  const { ending, keepIds, keepPayload, setKeepIds, resetKeep } = useHandOver(vehicle.id, validFrom)

  const rejectSave = (error: unknown) => {
    const dayError = handOverDayErrorKey(error)
    if (dayError) setDateError(handOverDayErrorText(t, dayError, ownerStart))
    else toast.error(getErrorMessage(error, t('detail.customerUpdateFailed')))
  }

  const save = async () => {
    const invalid = unchanged ? null : validateHandOverDay(validFrom, todayIsoDay(), ownerStart)
    if (invalid) {
      setDateError(handOverDayErrorText(t, invalid, ownerStart))
      return
    }
    try {
      if (!unchanged) {
        await vehicleHandOver.handOver(
          {
            id: vehicle.id,
            data: { customer_id: selected?.id ?? null, owner_valid_from: validFrom, ...keepPayload },
          },
          selected,
        )
        toast.success(t('detail.customerUpdated'))
      }
      setOpen(false)
    } catch (error: unknown) {
      rejectSave(error)
    }
  }

  return {
    openDialog,
    transferProps: vehicleHandOver.transferProps,
    dialogProps: {
      open,
      onOpenChange: setOpen,
      selected,
      onSelect: setSelected,
      onSave: save,
      validFrom,
      onValidFromChange: changeValidFrom,
      dateError,
      minDate: ownerStart,
      // The holder assigned today is replaced, not ended (the API corrects the same-day row).
      replacesToday: replacesHolderToday(unchanged, ownerStart, validFrom, selected !== null, owner?.source === 'MANUAL'),
      maxDate: todayIsoDay(),
      currentOwner: owner ? formatPartyCustomerName(owner.customer) : vehicle.customer ? getCustomerName(vehicle.customer) : null,
      pending: vehicleHandOver.isPending,
      unchanged,
      // Only a real holder change ends anything or leaves open orders with the previous holder.
      holderChange: unchanged ? undefined : holderChangeImpact(vehicle, parties, { ending, keepIds, onKeepChange: setKeepIds }),
    },
  }
}
