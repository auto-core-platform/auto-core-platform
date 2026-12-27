import { useTranslation } from 'react-i18next'
import type { BookedDeliveryNote } from '@/lib/booked-delivery-note'
import { formatDateTime, formatNumber } from '@/lib/format'

export function BookedDeliveryNoteWarning({ booked }: { booked: BookedDeliveryNote | null }) {
  const { t } = useTranslation('common')
  if (!booked) return null
  return (
    <p role="alert" className="rounded-md border border-border bg-muted/40 p-3 text-sm font-medium">
      {t('bookedDeliveryNote.message', {
        reference: booked.reference,
        date: formatDateTime(booked.bookedAt),
        quantity: formatNumber(booked.quantity, { maximumFractionDigits: 3 }),
        person: booked.bookedBy ?? t('bookedDeliveryNote.unknownPerson'),
      })}
    </p>
  )
}
