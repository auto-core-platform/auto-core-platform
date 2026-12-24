import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'

/** Waits for a photo that is still being processed, so the new damage does not miss it, and for area and type. */
export function CheckInAddMarkerButton({
  readOnly,
  isCapturing,
  missingChoice,
  label,
  onAdd,
}: {
  readOnly: boolean
  isCapturing: boolean
  missingChoice: string | null
  label: string
  onAdd: () => void
}) {
  const { t } = useTranslation('workshop')
  const blocked = isCapturing ? t('checkIn.media.addMarkerBlocked') : missingChoice
  const reason = readOnly ? null : blocked
  return (
    <>
      <Button
        data-action-exempt="ui-state"
        type="button"
        className="min-h-11"
        disabled={readOnly || Boolean(blocked)}
        aria-describedby={disabledReasonDescribedBy('check-in-add-marker-reason', reason)}
        onClick={onAdd}
        data-testid="check-in-add-marker"
      >
        {label}
      </Button>
      <DisabledReason id="check-in-add-marker-reason" reason={reason} />
    </>
  )
}
