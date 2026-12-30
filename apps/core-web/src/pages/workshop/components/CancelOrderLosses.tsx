import { useTranslation } from 'react-i18next'
import type { CancelWorkshopOrderPreviewResponse } from '@/api/workshop'
import { formatDateTime, formatQuantity } from '@/lib/format/display'

/** AUT-4028: what goes away with the order: appointment, estimates and reserved parts. */
export function CancelOrderLosses({ losses }: { losses?: CancelWorkshopOrderPreviewResponse }) {
  const { t } = useTranslation('workshop')
  const { appointment, estimates = [], reservedParts = [] } = losses ?? {}
  if (!appointment && estimates.length === 0 && reservedParts.length === 0) return null
  return (
    <div className="text-sm" data-testid="cancel-order-losses">
      <p className="font-medium">{t('cancelUndo.losses')}</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {appointment ? (
          <li>
            {t('cancelUndo.appointment', { when: formatDateTime(appointment.startAt) })}
            {appointment.bayName ? ` · ${appointment.bayName}` : null}
          </li>
        ) : null}
        {estimates.map((estimate, index) => (
          <li key={index}>{t(`cancelUndo.estimate.${estimate.status}`, { version: estimate.versionNumber })}</li>
        ))}
        {reservedParts.map((part) => (
          <li key={part.lineItemId} className="break-words">
            {t('cancelUndo.reservedPart', { quantity: formatQuantity(part.quantity), part: part.description })}
          </li>
        ))}
      </ul>
    </div>
  )
}
