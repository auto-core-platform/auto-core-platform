import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { previewBookingNote } from './loaner-booking-form'

/** The booking note, cut short with "more" when it is long. Nothing when the booking has no note. */
export function LoanerBookingNote({ booking }: { booking: Pick<LoanerBooking, 'id' | 'notes'> }) {
  const { t } = useTranslation('workshop')
  const [expanded, setExpanded] = useState(false)
  const note = booking.notes?.trim()
  if (!note) return null
  const preview = previewBookingNote(note)

  return (
    <p className='text-base text-muted-foreground md:text-sm' data-testid={`loaner-note-${booking.id}`}>
      <span className='sr-only'>{t('loaner.note.label')}: </span>
      <span className='whitespace-pre-line break-words'>{expanded || !preview ? note : preview}</span>
      {preview ? (
        <button
          type='button'
          className='ml-1 inline-flex min-h-11 items-center px-1 font-medium text-primary underline-offset-4 hover:underline'
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? t('loaner.note.less') : t('loaner.note.more')}
        </button>
      ) : null}
    </p>
  )
}
