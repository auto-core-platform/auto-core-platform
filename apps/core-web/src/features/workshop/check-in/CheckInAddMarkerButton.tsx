import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'

/** Waits for a photo that is still being processed, so the new damage does not miss it. */
export function CheckInAddMarkerButton({
  readOnly,
  isCapturing,
  onAdd,
}: {
  readOnly: boolean
  isCapturing: boolean
  onAdd: () => void
}) {
  const { t } = useTranslation('workshop')
  const reason = isCapturing ? t('checkIn.media.addMarkerBlocked') : null
  return (
    <>
      <Button
        data-action-exempt="ui-state"
        type="button"
        className="min-h-11"
        disabled={readOnly || isCapturing}
        aria-describedby={reason ? 'check-in-add-marker-reason' : undefined}
        onClick={onAdd}
        data-testid="check-in-add-marker"
      >
        {t('checkIn.actions.addDamageMarker')}
      </Button>
      <DisabledReason id="check-in-add-marker-reason" reason={reason} />
    </>
  )
}
