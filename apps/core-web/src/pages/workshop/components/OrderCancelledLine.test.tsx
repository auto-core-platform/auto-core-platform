import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { changeUiLanguage } from '@/lib/i18n'
import { OrderCancelledLine } from './OrderCancelledLine'

const order = {
  status: 'CANCELLED',
  cancelled_at: '2026-03-04T10:00:00Z',
  cancelledByName: 'Maria Muster',
  cancel_reason: 'NO_SHOW',
  cancel_note: 'Zweimal angerufen',
} as const

describe('OrderCancelledLine (AUT-4028)', () => {
  it.each([
    ['de', 'Storniert am 04.03.2026 von Maria Muster · Nicht erschienen · Zweimal angerufen'],
    ['en', /Cancelled on .* by Maria Muster · No-show · Zweimal angerufen/],
  ])('names date, person, reason and note (%s)', async (language, text) => {
    await changeUiLanguage(language as 'de' | 'en')
    render(<OrderCancelledLine order={order} />)

    expect(screen.getByTestId('order-cancelled-line')).toHaveTextContent(text)
    await changeUiLanguage('de')
  })

  it('leaves out what is unknown', () => {
    render(<OrderCancelledLine order={{ ...order, cancelledByName: null, cancel_reason: null, cancel_note: null }} />)

    expect(screen.getByTestId('order-cancelled-line')).toHaveTextContent(/^Storniert am [\d.]+$/)
  })

  it('shows nothing on an open order or an old cancellation', () => {
    render(<OrderCancelledLine order={{ ...order, status: 'SCHEDULED' }} />)
    render(<OrderCancelledLine order={{ ...order, cancelled_at: null }} />)

    expect(screen.queryByTestId('order-cancelled-line')).not.toBeInTheDocument()
  })
})
