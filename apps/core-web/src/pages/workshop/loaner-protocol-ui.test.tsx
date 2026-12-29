import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

import { accessForRole } from '@/access/test-access'
import * as protocolApi from '@/api/loaner-protocol'
import type { LoanerBooking } from '@/api/loaner-vehicles'
import { changeUiLanguage, ensureNamespaceLoaded, initI18n } from '@/lib/i18n'
import workshopDe from '../../../../../locales/de/workshop.json'
import { LoanerBookingRateField } from './LoanerBookingRateField'
import { LoanerClaimDeadline, LoanerPrintSignatureArea } from './LoanerPrintProtocol'
import { LoanerRateHint } from './loaner-rate-hint'
import { LoanerSignDialog } from './LoanerSignDialog'
import { LoanerTermsText } from './loaner-terms-summary'

const role = vi.hoisted(() => ({ current: 'ADMIN' }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => accessForRole(role.current as never) }))
vi.mock('@/api/loaner-protocol')
// The canvas pad is tested with the check-in; here a button stands for the drawn signature.
vi.mock('@/features/workshop/check-in/CheckInSignaturePad', () => ({
  CheckInSignaturePad: (props: {
    intro: React.ReactNode
    onInkChange: (ink: boolean) => void
    padRef: { current: unknown }
  }) => {
    props.padRef.current = { toPngBlob: async () => new Blob(['png'], { type: 'image/png' }) }
    return (
      <div>
        {props.intro}
        <button type='button' onClick={() => props.onInkChange(true)}>
          draw
        </button>
      </div>
    )
  },
}))

const texts = workshopDe.loanerProtocol
const sign = vi.fn()
const terms = { deductibleCents: 100000, text: 'Regeln', version: 1, dailyRateCents: null, insuranceNote: null }
const withProtocol = (data: object) =>
  vi.mocked(protocolApi.useLoanerProtocol).mockReturnValue({ data } as ReturnType<typeof protocolApi.useLoanerProtocol>)

const booking = { id: 'b1', status: 'HANDED_OVER' } as LoanerBooking

describe('loaner protocol UI (AUT-3992)', () => {
  beforeEach(async () => {
    await initI18n()
    await changeUiLanguage('de')
    await ensureNamespaceLoaded('workshop')
    role.current = 'ADMIN'
    sign.mockReset().mockResolvedValue({})
    vi.mocked(protocolApi.useSignLoanerProtocol).mockReturnValue({ mutateAsync: sign, isPending: false } as never)
    withProtocol({ terms, signatures: [] })
  })
  afterEach(cleanup)

  it('asks for the deductible tick before the signature can be saved', async () => {
    const onClose = vi.fn()
    render(<LoanerSignDialog bookingId='b1' phase='HANDOVER' signerName='Erika Muster' onClose={onClose} />)
    expect(screen.getByTestId('loaner-deductible')).toHaveTextContent('1.000,00')
    const save = screen.getByRole('button', { name: texts.save })
    fireEvent.click(screen.getByRole('button', { name: 'draw' }))
    expect(save).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.missingAck)

    fireEvent.click(screen.getByRole('checkbox', { name: texts.acknowledgeAria }))
    fireEvent.click(save)

    await waitFor(() => expect(sign).toHaveBeenCalledTimes(1))
    expect(sign.mock.calls[0][0]).toMatchObject({
      phase: 'HANDOVER',
      signedByName: 'Erika Muster',
      deductibleAcknowledged: true,
      signature: expect.stringMatching(/^data:image\/png;base64,/),
    })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('needs no tick at return and offers paper', () => {
    const onClose = vi.fn()
    render(<LoanerSignDialog bookingId='b1' phase='RETURN' signerName='Erika Muster' onClose={onClose} />)
    expect(screen.queryByRole('checkbox')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: texts.onPaper }))
    expect(onClose).toHaveBeenCalled()
  })

  it('saves a return signature', async () => {
    const onClose = vi.fn()
    render(<LoanerSignDialog bookingId='b1' phase='RETURN' signerName='Erika Muster' onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'draw' }))
    fireEvent.click(screen.getByRole('button', { name: texts.save }))

    await waitFor(() => expect(sign).toHaveBeenCalledTimes(1))
    expect(sign.mock.calls[0][0]).toEqual({
      phase: 'RETURN',
      signedByName: 'Erika Muster',
      signature: expect.stringMatching(/^data:image\/png;base64,/),
      deductibleAcknowledged: undefined,
    })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('labels the rate of approved terms, and tells no rate from a free loan', () => {
    const text = (dailyRateCents: number | null) => {
      const { unmount } = render(<LoanerTermsText terms={{ ...terms, dailyRateCents } as never} />)
      const shown = screen.getByTestId('loaner-terms-text').textContent
      unmount()
      return shown
    }
    expect(text(4500)).toMatch(/€\s45,00 pro Tag inkl\. USt/)
    expect(text(0)).toContain(texts.free)
    expect(text(null)).toContain(`${workshopDe.loanerPrint.dailyRate}: —`)
    expect(text(null)).not.toContain(texts.free)
  })

  it('links to signing while unsigned and to the signed PDF afterwards', () => {
    const area = (signatures: object[]) => (
      <MemoryRouter>
        <LoanerPrintSignatureArea booking={booking} protocol={{ terms, signatures } as never} phase='HANDOVER' />
      </MemoryRouter>
    )
    const { rerender } = render(area([]))
    expect(screen.getByTestId('loaner-paper-deductible')).toHaveTextContent('1.000,00')
    expect(screen.getByRole('link', { name: texts.signButton.HANDOVER })).toHaveAttribute('href', '/?sign=HANDOVER')

    rerender(area([{ phase: 'HANDOVER', signedByName: 'Erika Muster', signedAt: new Date().toISOString() }]))
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByTestId('loaner-paper-deductible')).toBeNull()
    expect(screen.getByRole('button', { name: /PDF/ })).toBeInTheDocument()
  })

  it('shows the claim deadline only when there is one', () => {
    const { rerender, container } = render(<LoanerClaimDeadline booking={{ damageClaimDueOn: null, damageClaimRule: null }} />)
    expect(container).toBeEmptyDOMElement()

    rerender(<LoanerClaimDeadline booking={{ damageClaimDueOn: '2030-03-05', damageClaimRule: 'DE_6_MONTHS' }} />)
    expect(screen.getByTestId('loaner-claim-deadline')).toHaveTextContent('05.03.2030')
  })

  it('warns when a free loan gets a daily rate in the booking', () => {
    const rate = { state: { text: '20', free: false, reason: '' }, storedCents: 0 } as never
    render(<LoanerBookingRateField rate={rate} />)

    expect(screen.getByRole('status')).toHaveTextContent(workshopDe.loaner.rateHint)
  })

  it('warns about insurance only for the first rate above 0', () => {
    const { rerender, container } = render(<LoanerRateHint entered='0' stored={null} />)
    expect(container).toBeEmptyDOMElement()

    rerender(<LoanerRateHint entered='25' stored={null} />)
    expect(screen.getByRole('status')).toHaveTextContent(workshopDe.loaner.rateHint)

    rerender(<LoanerRateHint entered='30' stored={2500} />)
    expect(container).toBeEmptyDOMElement()
  })
})
