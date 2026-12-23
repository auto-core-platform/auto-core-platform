import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  describe.each(['de', 'en'] as const)('%s locale', (lng) => {
    beforeEach(async () => {
      await i18n.changeLanguage(lng)
    })
    afterEach(async () => {
      await i18n.changeLanguage('de')
    })

    it('shows the confirmation line without placeholder text', () => {
      renderPad()
      const label = i18n.t('checkIn.review.signatureAcknowledgementLabel', { ns: 'workshop', lng })
      expect(screen.getByText(label)).toBeInTheDocument()
      expect(document.body.textContent).not.toMatch(/TODO\(|Platzhalter|placeholder/i)
      expect(label.split(/[.!?]\s/).length).toBeLessThanOrEqual(2)
    })

    it('gives the checkbox a short, non-empty accessible name', () => {
      renderPad()
      const aria = i18n.t('checkIn.review.signatureAcknowledgementAria', { ns: 'workshop', lng })
      const label = i18n.t('checkIn.review.signatureAcknowledgementLabel', { ns: 'workshop', lng })
      const checkbox = screen.getByRole('checkbox', { name: aria })
      const name = checkbox.getAttribute('aria-label') ?? ''
      expect(name).toBe(aria)
      expect(name.length).toBeGreaterThan(0)
      expect(name.length).toBeLessThanOrEqual(40)
      expect(name).not.toBe(label)
    })
  })

  // Regression: the pad followed the dark theme while the ink is dark, so the customer saw no ink.
  it('keeps the signature surface light, whatever the app theme, because the ink is dark', () => {
    renderPad()

    expect(screen.getByTestId('check-in-signature-canvas')).toHaveClass('theme-light', 'bg-card')
  })

  // AUT-3905: the flow keeps the strokes, so reopening the pad must bring them back, unless the entries changed.
  it.each([
    { basis: 'same', kept: true },
    { basis: 'changed', kept: false },
  ])('reopens with kept strokes only for $basis entries', ({ basis, kept }) => {
    const inkRef = { current: { strokes: [[{ x: 1, y: 1 }, { x: 9, y: 9 }]], basis: 'same' } }
    const padRef = createRef<CheckInSignaturePadHandle | null>()
    const onInkChange = vi.fn()
    const onClear = vi.fn()
    render(
      <I18nextProvider i18n={i18n}>
        <CheckInSignaturePad
          readOnly={false}
          signedByName=""
          onSignedByNameChange={vi.fn()}
          acknowledged={false}
          onAcknowledgedChange={vi.fn()}
          padRef={padRef}
          inkRef={inkRef}
          inkBasis={basis}
          onInkChange={onInkChange}
          onSignatureCanvasClear={onClear}
        />
      </I18nextProvider>,
    )
    expect(padRef.current?.hasInk()).toBe(kept)
    expect(onInkChange.mock.calls).toEqual([[kept]])
    expect(onClear).toHaveBeenCalledTimes(kept ? 0 : 1)
  })

  it('drops ink as soon as the entries change while the pad is open', () => {
    const inkRef = { current: { strokes: [[{ x: 1, y: 1 }, { x: 9, y: 9 }]], basis: 'signed' } }
    const padRef = createRef<CheckInSignaturePadHandle | null>()
    const pad = (basis: string) => (
      <I18nextProvider i18n={i18n}>
        <CheckInSignaturePad
          readOnly={false}
          signedByName=""
          onSignedByNameChange={vi.fn()}
          acknowledged={false}
          onAcknowledgedChange={vi.fn()}
          padRef={padRef}
          inkRef={inkRef}
          inkBasis={basis}
        />
      </I18nextProvider>
    )
    const { rerender } = render(pad('signed'))
    expect(padRef.current?.hasInk()).toBe(true)
    rerender(pad('changed'))
    expect(padRef.current?.hasInk()).toBe(false)
  })

  it('updates signer name on input', () => {
    const { onName } = renderPad()
    fireEvent.change(screen.getByTestId('check-in-signed-by-name'), {
      target: { value: 'A' },
    })
    expect(onName).toHaveBeenCalled()
  })
})
