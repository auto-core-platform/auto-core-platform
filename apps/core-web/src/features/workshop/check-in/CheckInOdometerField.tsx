import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { IntakeOdometerField } from '@/components/workshop/IntakeOdometerField'
import { createConfirmCheckInOdometerAction } from '@/features/actions/page-control-actions'
import { CheckInRegistryButton } from './CheckInRegistryButton'
import { useCheckInOdometer } from './useCheckInOdometer'

type Props = {
  orderId: string
  vehicleId: string | null | undefined
  value: number | null
  readOnly: boolean
  onChange: (value: number | null) => void
  onPendingChange: (pending: boolean) => void
  unreadable: boolean
  onUnreadableChange: (unreadable: boolean) => void
}

/** The intake dialog's km field on the check-in; only a valid and, if lower, confirmed reading is saved. */
export function CheckInOdometerField({ orderId, vehicleId, value, readOnly, onChange, onPendingChange, unreadable, onUnreadableChange }: Props) {
  const { t } = useTranslation('workshop')
  const odometer = useCheckInOdometer({ vehicleId: vehicleId ?? '', value, readOnly, onChange })

  useEffect(() => {
    onPendingChange(odometer.pending)
    return () => onPendingChange(false)
  }, [odometer.pending, onPendingChange])

  return (
    <div className="space-y-2" onBlur={odometer.settle}>
      <IntakeOdometerField
        id="check-in-odometer"
        className="min-h-11"
        disabled={readOnly}
        value={odometer.text}
        onChange={odometer.change}
        last={odometer.last}
        warning={odometer.warning}
        confirmed={odometer.confirmed}
        unreadable={unreadable}
        onUnreadableChange={onUnreadableChange}
      />
      {odometer.lastUnavailable && !readOnly ? (
        <p className="text-xs text-muted-foreground" data-testid="odometer-last-unavailable">
          {t('checkIn.odometer.lastUnavailable')}
        </p>
      ) : null}
      {odometer.needsConfirm ? (
        <CheckInRegistryButton
          createAction={createConfirmCheckInOdometerAction}
          recordId={orderId}
          enabled
          variant="outline"
          className="min-h-11"
          onRun={odometer.confirm}
        />
      ) : null}
    </div>
  )
}
