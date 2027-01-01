import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { deVehicles } from '@/test/de-vehicles'
import deCommon from '../../../../../locales/de/common.json'
import { PickerlContactCell, PickerlPhoneCell } from './PickerlContactCell'

afterEach(cleanup)

describe('PickerlPhoneCell (AUT-4905)', () => {
  const further = [{ phone: '0316 555123', kind: 'WORK' as const, note: null }]

  it('links only the preferred number, which the consent covers', () => {
    render(<PickerlPhoneCell phone="0664 1000001" phoneContact="GRANTED" furtherPhones={further} emDash="—" />)
    expect(screen.getByRole('link', { name: '0664 1000001' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))

    const numbers = screen.getByRole('dialog', { name: deCommon.customerPhones.others })
    expect(numbers).toHaveTextContent('0316 555123Arbeit')
    expect(within(numbers).queryByRole('link')).not.toBeInTheDocument()
  })
})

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
