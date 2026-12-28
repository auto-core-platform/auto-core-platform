import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import {
  useDecommissionVehicle,
  useDeleteVehicle,
  useReactivateVehicle,
  useVehicleDeletionCheck,
  type VehicleDecommissionReason,
} from '@/api/vehicle-lifecycle'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TitledDialog } from '@/components/ui/titled-dialog'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import type { VehicleDetailResponse } from './vehicle-detail-model'

const REASONS: VehicleDecommissionReason[] = ['SCRAPPED', 'EXPORTED', 'SOLD']

function DecommissionDialog({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const { t } = useTranslation('vehicles')
  const decommission = useDecommissionVehicle(vehicleId)
  const [reason, setReason] = useState<VehicleDecommissionReason | ''>('')
  const blocked = reason ? null : t('lifecycle.decommission.reasonMissing')

  const submit = async () => {
    if (!reason) return
    try {
      await decommission.mutateAsync(reason)
      toast.success(t('lifecycle.decommission.done'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('lifecycle.decommission.failed')))
    }
  }

  return (
    <TitledDialog open onClose={onClose} title={t('lifecycle.decommission.title')}>
      <div className="space-y-2">
        <div className="flex items-center gap-4 sm:gap-2">
          <Label htmlFor="decommission-reason" className={REQUIRED_LABEL_CLASS}>{t('lifecycle.reason')}</Label>
          <InfoHint label={t('lifecycle.decommission.infoAria')}>{t('lifecycle.decommission.info')}</InfoHint>
        </div>
        <Select value={reason} onValueChange={(next) => setReason(next as VehicleDecommissionReason)}>
          <SelectTrigger id="decommission-reason" className="min-h-11 w-full" aria-required>
            <SelectValue placeholder={t('lifecycle.decommission.reasonPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {REASONS.map((value) => (
              <SelectItem key={value} value={value} className="min-h-11">{t(`lifecycle.reasons.${value}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col items-end gap-1">
        <Button
          className="min-h-11"
          disabled={!reason || decommission.isPending}
          aria-describedby={disabledReasonDescribedBy('decommission-blocked', blocked)}
          data-action-id={ids.vehicleDecommission}
          onClick={() => void submit()}
        >
          {t('lifecycle.decommission.action')}
        </Button>
        <DisabledReason id="decommission-blocked" reason={blocked} />
      </div>
    </TitledDialog>
  )
}

/** Why the delete button is disabled: still checking, the check failed, or what hangs on the vehicle. */
function useDeleteBlockedReason(vehicleId: string): string | null {
  const { t } = useTranslation('vehicles')
  const { t: te } = useTranslation('errors')
  const check = useVehicleDeletionCheck(vehicleId, true)
  if (check.isError) return t('lifecycle.delete.checkFailed')
  if (!check.data) return t('lifecycle.delete.checking')
  return check.data.blocker ? te(`codes.${check.data.blocker}`) : null
}

function DeleteDialog({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const { t } = useTranslation('vehicles')
  const navigate = useNavigate()
  const remove = useDeleteVehicle(vehicleId)
  const blocked = useDeleteBlockedReason(vehicleId)

  const submit = async () => {
    try {
      await remove.mutateAsync()
      toast.success(t('lifecycle.delete.done'))
      navigate(APP_ROUTE_PATHS.vehicles, { replace: true })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('lifecycle.delete.failed')))
    }
  }

  return (
    <TitledDialog open onClose={onClose} title={t('lifecycle.delete.title')}>
      <div className="flex flex-col items-end gap-1">
        <Button
          variant="destructive"
          className="min-h-11"
          disabled={blocked !== null || remove.isPending}
          aria-describedby={disabledReasonDescribedBy('delete-blocked', blocked)}
          data-action-id={ids.vehicleDelete}
          onClick={() => void submit()}
        >
          {t('lifecycle.delete.action')}
        </Button>
        <DisabledReason id="delete-blocked" reason={blocked} />
      </div>
    </TitledDialog>
  )
}

/** Banner of a retired vehicle and the dialogs behind retire, reactivate and delete (AUT-3642). */
export function VehicleLifecycle({ vehicle }: { vehicle: VehicleDetailResponse }) {
  const { t } = useTranslation('vehicles')
  const actions = createVehiclePageActions(t)
  const access = useAccess()
  const runContext = useRecordActionNavigation()
  const reactivate = useReactivateVehicle(vehicle.id)
  const [dialog, setDialog] = useState<'decommission' | 'delete' | null>(null)
  const close = () => setDialog(null)

  const canRun = (action: typeof actions.decommission) => action.isAllowed(access) && action.isEnabled(vehicle)

  useActionParamOpen(ids.vehicleDecommission, () => {
    if (canRun(actions.decommission)) setDialog('decommission')
  })
  useActionParamOpen(ids.vehicleDelete, () => {
    if (canRun(actions.delete)) setDialog('delete')
  })
  const { mutateAsync } = reactivate
  const runReactivate = useCallback(async () => {
    try {
      await mutateAsync()
      toast.success(t('lifecycle.reactivate.done'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('lifecycle.reactivate.failed')))
    }
  }, [mutateAsync, t])
  useActionParamOpen(ids.vehicleReactivate, () => {
    if (canRun(actions.reactivate)) void runReactivate()
  })

  return (
    <>
      {vehicle.decommissioned_at ? (
        <div role="status" data-testid="vehicle-decommissioned" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted px-4 py-3 text-sm">
          <p className="font-medium">
            {t('lifecycle.banner', {
              reason: vehicle.decommission_reason ? t(`lifecycle.reasons.${vehicle.decommission_reason}`) : '',
              date: formatDate(vehicle.decommissioned_at),
            })}
          </p>
          <RegistryActionButton variant="outline" className="min-h-11" action={actions.reactivate} record={vehicle} runContext={runContext} access={access} />
        </div>
      ) : null}
      {dialog === 'decommission' ? <DecommissionDialog vehicleId={vehicle.id} onClose={close} /> : null}
      {dialog === 'delete' ? <DeleteDialog vehicleId={vehicle.id} onClose={close} /> : null}
    </>
  )
}
