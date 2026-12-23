import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WorkshopExtraWorkIssued } from '@/api/workshop-extra-work'
import { registerGermanUiForTests } from '@/test/german-ui'
import ExtraWorkDialog from './ExtraWorkDialog'

const mockResolve = vi.fn()
const mockRetry = vi.fn()
type IssuedQuery = { data?: WorkshopExtraWorkIssued; isLoading: boolean; isError: boolean; refetch: () => void }
const noIssuedParts: IssuedQuery = { data: { split_invoicing_enabled: true, goodwill_payer_configured: true, issued_lines: [] }, isLoading: false, isError: false, refetch: mockRetry }
let issuedQuery = noIssuedParts

vi.mock('@/api/workshop-extra-work', () => ({
  useResolveWorkshopExtraWork: () => ({ mutateAsync: mockResolve, isPending: false }),
  useWorkshopExtraWorkIssued: () => issuedQuery,
}))

registerGermanUiForTests()

const conflict = { estimateNumber: 'KV-2026-0004', approvedGross: '323.88', currentGross: '611.88', declined: true }

const renderDialog = (onClose = vi.fn()) =>
  render(
    <MemoryRouter>
      <ExtraWorkDialog orderId="order-1" conflict={conflict} resume={vi.fn()} onClose={onClose} />
    </MemoryRouter>,
  )

const issuedPart = (overrides: Partial<WorkshopExtraWorkIssued['issued_lines'][number]> = {}) => ({
  line_id: 'line-1',
  task_id: 'task-1',
  description: 'Bremsbelag',
  movable: true,
  ...overrides,
})

const withIssued = (issued_lines: WorkshopExtraWorkIssued['issued_lines'], split_invoicing_enabled = true, goodwill_payer_configured = true) => {
  issuedQuery = { ...noIssuedParts, data: { split_invoicing_enabled, goodwill_payer_configured, issued_lines } }
}

const confirmButton = () => screen.getByRole('button', { name: 'Übernehmen' })

describe('ExtraWorkDialog (AUT-3871)', () => {
  afterEach(() => {
    cleanup()
    mockResolve.mockReset()
    mockRetry.mockReset()
    issuedQuery = noIssuedParts
  })

  it('focuses the preselected way, so the hint tooltip does not open over the amounts', async () => {
    renderDialog()

    await waitFor(() => expect(screen.getByRole('radio', { name: /begrenzen/i })).toHaveFocus())
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('starts with the German amount and takes a whole number too', async () => {
    mockResolve.mockResolvedValue({})
    renderDialog()
    fireEvent.click(screen.getByRole('radio', { name: /zugestimmt/i }))
    const amount = screen.getByRole('textbox', { name: /Betrag/ })
    expect(amount).toHaveValue('611,88')
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Erika Musterfrau' } })
    fireEvent.change(amount, { target: { value: '612' } })

    fireEvent.submit(screen.getByTestId('extra-work-consent').closest('form')!)

    await waitFor(() => expect(mockResolve).toHaveBeenCalled())
    expect(mockResolve.mock.calls[0][0].body).toMatchObject({ amount_gross: '612.00' })
  })

  it('accepts the amount with a decimal comma and sends it with a point', async () => {
    mockResolve.mockResolvedValue({})
    renderDialog()
    fireEvent.click(screen.getByRole('radio', { name: /zugestimmt/i }))
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Erika Musterfrau' } })
    fireEvent.change(screen.getByRole('textbox', { name: /Betrag/ }), { target: { value: '611,88' } })

    fireEvent.submit(screen.getByTestId('extra-work-consent').closest('form')!)

    await waitFor(() => expect(mockResolve).toHaveBeenCalled())
    expect(mockResolve.mock.calls[0][0].body).toMatchObject({ mode: 'CUSTOMER_AGREED', amount_gross: '611.88' })
  })

  it('limits without a cost bearer when no extra part was issued (AUT-4400)', async () => {
    mockResolve.mockResolvedValue({})
    renderDialog()
    expect(screen.queryByTestId('extra-work-issued')).toBeNull()

    fireEvent.click(confirmButton())

    await waitFor(() => expect(mockResolve).toHaveBeenCalled())
    expect(mockResolve.mock.calls[0][0].body).toEqual({ mode: 'LIMIT_TO_APPROVED' })
  })

  it('moves an issued extra part to the chosen cost bearer, only with a reason (AUT-4400)', async () => {
    withIssued([issuedPart()])
    mockResolve.mockResolvedValue({})
    renderDialog()
    expect(confirmButton()).toBeDisabled()
    expect(confirmButton()).toHaveAccessibleDescription('Grund eingeben')
    expect(screen.getByRole('radio', { name: 'Intern' })).toBeChecked()

    fireEvent.click(screen.getByRole('radio', { name: 'Kulanz' }))
    fireEvent.change(screen.getByLabelText(/^Grund/), { target: { value: ' Werkstattfehler ' } })
    fireEvent.click(confirmButton())

    await waitFor(() => expect(mockResolve).toHaveBeenCalled())
    expect(mockResolve.mock.calls[0][0].body).toEqual({
      mode: 'LIMIT_TO_APPROVED',
      issued_lines_bearer: 'GOODWILL',
      reason: 'Werkstattfehler',
    })
  })

  it('does not offer goodwill without a payer for it (AUT-4400)', () => {
    withIssued([issuedPart()], true, false)
    renderDialog()

    const goodwill = screen.getByRole('radio', { name: 'Kulanz' })
    expect(goodwill).toBeDisabled()
    expect(goodwill).toHaveAccessibleDescription('Kulanz: kein Empfänger hinterlegt')
    expect(screen.getByRole('radio', { name: 'Intern' })).toBeEnabled()
  })

  it('names taking the issue back, with a link to the line (AUT-4400)', () => {
    withIssued([issuedPart()])
    const onClose = vi.fn()
    renderDialog(onClose)

    const link = screen.getByRole('link', { name: 'Entnahme zurücknehmen: Bremsbelag' })
    expect(link).toHaveAttribute('href', '/workshop/orders/order-1?task=task-1&line=line-1')
    fireEvent.click(link)
    expect(onClose).toHaveBeenCalled()
  })

  it.each([
    ['split invoicing is off', [issuedPart()], false],
    ['an approved line grew', [issuedPart({ movable: false })], true],
  ])('asks to take the issue back first when %s (AUT-4400)', (_case, lines, split) => {
    withIssued(lines, split)
    renderDialog()

    expect(confirmButton()).toBeDisabled()
    expect(confirmButton()).toHaveAccessibleDescription('Erst die Entnahme zurücknehmen')
    expect(screen.queryByRole('radio', { name: 'Intern' })).toBeNull()
    expect(screen.queryByText('Kulanz/Intern: „Geteilte Rechnungen“ ist aus') === null).toBe(split)
  })

  it('keeps the consent way open while an issued part blocks limiting (AUT-4400)', () => {
    withIssued([issuedPart()])
    renderDialog()

    fireEvent.click(screen.getByRole('radio', { name: /zugestimmt/i }))

    expect(screen.queryByTestId('extra-work-issued')).toBeNull()
  })

  it('waits for the issued parts and offers a reload when they fail to load (AUT-4400)', () => {
    issuedQuery = { ...noIssuedParts, data: undefined, isLoading: true }
    renderDialog()
    expect(confirmButton()).toHaveAccessibleDescription('Entnommene Teile werden geprüft')
    cleanup()

    issuedQuery = { ...noIssuedParts, data: undefined, isError: true }
    renderDialog()
    expect(screen.getByRole('alert')).toHaveTextContent('Entnommene Teile nicht geladen')
    fireEvent.click(screen.getByRole('button', { name: 'Erneut laden' }))
    expect(mockRetry).toHaveBeenCalled()
  })
})
