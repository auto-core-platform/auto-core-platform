import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { deVehicles } from '@/test/de-vehicles'
import { PickerlContactCell } from './PickerlContactCell'

afterEach(cleanup)

const entry = { contactedAt: '2026-01-15T10:00:00.000Z', channel: 'PHONE' as const, actorName: 'Eva Berger', emDash: '—' }

describe('PickerlContactCell (AUT-3699)', () => {
  it('keeps an earlier entry without a result readable', () => {
    render(<PickerlContactCell {...entry} outcome={null} note="Mailbox" />)
    expect(screen.getByText(/Telefon · Eva Berger/)).toBeInTheDocument()
    expect(screen.getByText('Mailbox')).toBeInTheDocument()
    expect(screen.queryByTestId('pickerl-contact-outcome')).not.toBeInTheDocument()
  })

  it('shows a saved result with the words of the warranty list', () => {
    render(<PickerlContactCell {...entry} outcome="DECLINED" />)
    expect(screen.getByTestId('pickerl-contact-outcome')).toHaveTextContent(deVehicles.followUp.outcomes.DECLINED)
  })
})
