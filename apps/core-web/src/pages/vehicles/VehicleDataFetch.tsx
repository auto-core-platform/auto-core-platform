import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useVehicleIdentityLookup } from '@/api/vehicles'
import { useVehicleDataLookup } from '@/components/vehicles/use-vehicle-data-lookup'
import { VehicleDataDifferencesDialog } from '@/components/vehicles/VehicleDataDifferencesDialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { getErrorMessage } from '@/lib/error-utils'

type Props = { vehicle: { id: string; vin?: string | null } }

/** "Fahrzeugdaten abrufen" in the vehicle file; nothing without a VIN, permission or data provider (AUT-3644). */
export function VehicleDataFetch({ vehicle }: Props) {
  const { t } = useTranslation('vehicles')
  const { t: tc } = useTranslation('common')
  const access = useAccess()
  const actionNavigation = useRecordActionNavigation()
  const action = createVehiclePageActions(t).fetchData
  const allowed = action.isAllowed(access)
  const hasVin = action.isEnabled(vehicle)
  const lookup = useVehicleIdentityLookup('', allowed && hasVin)
  const available = lookup.data?.available === true
  const resolve = useVehicleDataLookup()
  const [confirming, setConfirming] = useState(false)

  // Cmd+K and the vehicle list arrive with `?action=`; it waits until the provider answer is in.
  const openFromLink = useCallback(
    (actionId: string) => {
      if (actionId !== ENTITY_ACTION_IDS.vehicleFetchData || !access.ready || lookup.isLoading) return false
      if (allowed && hasVin && available) setConfirming(true)
      return true
    },
    [access.ready, allowed, available, hasVin, lookup.isLoading],
  )
  useActionParamDispatch(openFromLink)

  if (!allowed || !hasVin || !available) return null

  const fetchData = async () => {
    try {
      await resolve.lookUp(vehicle.id)
      toast.success(t('detail.fetchDataDone'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('detail.fetchDataFailed')))
    }
  }

  return (
    <>
      <RegistryActionButton
        className="min-h-11 w-full"
        action={action}
        record={vehicle}
        runContext={actionNavigation}
        access={access}
        loading={resolve.isPending}
      />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('detail.fetchDataTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('detail.fetchDataText')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{tc('actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction className="min-h-11" onClick={() => void fetchData()}>
              {t('detail.fetchDataConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <VehicleDataDifferencesDialog {...resolve.comparisonProps} />
    </>
  )
}
