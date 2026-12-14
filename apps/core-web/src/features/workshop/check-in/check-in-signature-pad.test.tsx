import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { I18nextProvider } from 'react-i18next'
import { i18n } from '@/lib/i18n'
import {
  CheckInSignaturePad,
  type CheckInSignaturePadHandle,
} from './CheckInSignaturePad'

function renderPad() {
  const padRef = createRef<CheckInSignaturePadHandle | null>()
  const onName = vi.fn()
  const onAck = vi.fn()
  render(
    <I18nextProvider i18n={i18n}>
      <CheckInSignaturePad
        readOnly={false}
        signedByName=""
        onSignedByNameChange={onName}
        acknowledged={false}
        onAcknowledgedChange={onAck}
        padRef={padRef}
      />
    </I18nextProvider>,
  )
  return { padRef, onName, onAck }
}

describe('CheckInSignaturePad', () => {
  it('renders signer name field', () => {
    renderPad()
    expect(screen.getByTestId('check-in-signed-by-name')).toBeInTheDocument()
    expect(screen.getByTestId('check-in-signature-clear')).toHaveClass('min-h-11')
  })

  // AUT-2438 regression: no developer placeholder in any locale; one short confirmation line.
  it.each(['de', 'en'] as const)('shows the %s confirmation line without placeholder text', async (lng) => {
    await i18n.changeLanguage(lng)
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <CheckInSignaturePad
          readOnly={false}
          signedByName=""
          onSignedByNameChange={vi.fn()}
          acknowledged={false}
          onAcknowledgedChange={vi.fn()}
          padRef={createRef<CheckInSignaturePadHandle | null>()}
        />
      </I18nextProvider>,
    )
    const label = i18n.t('checkIn.review.signatureAcknowledgementLabel', { ns: 'workshop', lng })
    expect(screen.getByText(label)).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/TODO\(|Platzhalter|placeholder/i)
    expect(label.split(/[.!?]\s/).length).toBeLessThanOrEqual(2)
    await i18n.changeLanguage('de')
  })

  // Regression: the pad followed the dark theme while the ink is dark, so the customer saw no ink.
  it('keeps the signature surface light, whatever the app theme, because the ink is dark', () => {
    renderPad()

    expect(screen.getByTestId('check-in-signature-canvas')).toHaveClass('theme-light', 'bg-card')
  })

  it('updates signer name on input', () => {
    const { onName } = renderPad()
    fireEvent.change(screen.getByTestId('check-in-signed-by-name'), {
      target: { value: 'A' },
    })
    expect(onName).toHaveBeenCalled()
  })
})
