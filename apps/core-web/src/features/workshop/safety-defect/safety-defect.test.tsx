import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopOrder } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import { SafetyAnswerDialog } from './SafetyAnswerDialog'
import { SafetyDefectWarning } from './SafetyDefectWarning'

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/client')>()), fetchWithAuth }))

const DEFECT = {
  id: 'd1',
  workshop_task_id: 'a',
  finding_text: 'Traggelenk links ausgeschlagen',
  customer_informed: null,
  created_at: '2026-12-08T08:41:00.000Z',
}
const ORDER = {
  id: 'order-1',
  tasks: [{ id: 'a', title: 'Fahrwerk prüfen', lineItems: [] }],
  openSafetyDefects: [DEFECT],
} as unknown as WorkshopOrder

describe('SafetyDefectWarning (AUT-3197)', () => {
  it.each([
    ['de', 'Sicherheitsmangel', 'Kunde nicht informiert'],
    ['en', 'Safety defect', 'Customer not informed'],
  ] as const)('names the task and the defect, and a recorded "no" (%s)', async (language, title, notInformed) => {
    await changeUiLanguage(language)
    render(<SafetyDefectWarning order={{ ...ORDER, openSafetyDefects: [{ ...DEFECT, customer_informed: false }] }} />)

    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
    expect(screen.getByRole('listitem')).toHaveTextContent('Fahrwerk prüfen: Traggelenk links ausgeschlagen')
    expect(screen.getByText(notInformed)).toBeInTheDocument()
  })

  it('shows nothing without an open defect', () => {
    const { container } = render(<SafetyDefectWarning order={{ ...ORDER, openSafetyDefects: [] }} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('SafetyAnswerDialog (AUT-3197)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
    fetchWithAuth.mockReset().mockResolvedValue({ ok: true, json: async () => ORDER })
  })

  function renderDialog() {
    const onDecision = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SafetyAnswerDialog orderId='order-1' onDecision={onDecision} />
      </QueryClientProvider>,
    )
    return onDecision
  }

  it('asks for Ja or Nein, then for the name, and returns the answer', async () => {
    const onDecision = renderDialog()
    const confirm = screen.getByRole('button', { name: 'Übergeben' })
    expect(await screen.findByText(/Traggelenk links ausgeschlagen/)).toBeInTheDocument()
    expect(confirm).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Bitte Ja oder Nein wählen')

    fireEvent.click(screen.getByRole('radio', { name: 'Ja' }))
    expect(confirm).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Bitte Namen eintragen')

    fireEvent.change(screen.getByRole('textbox', { name: /Informierte Person/ }), { target: { value: ' Max Muster ' } })
    fireEvent.click(confirm)
    expect(onDecision).toHaveBeenCalledWith({ customerInformed: true, informedName: 'Max Muster' })
  })

  it('accepts "Nein" without a name', () => {
    const onDecision = renderDialog()
    fireEvent.click(screen.getByRole('radio', { name: 'Nein' }))
    fireEvent.click(screen.getByRole('button', { name: 'Übergeben' }))
    expect(onDecision).toHaveBeenCalledWith({ customerInformed: false })
  })

  it('returns null when cancelled', () => {
    const onDecision = renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(onDecision).toHaveBeenCalledWith(null)
  })
})
