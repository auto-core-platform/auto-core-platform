import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as estimateApi from '@/api/workshop-estimates'
import type { WorkshopEstimateVersionDetail, WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { RecordEstimateDecisionDialog } from './RecordEstimateDecisionDialog'

vi.mock('@/api/workshop-estimates', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')
  return { ...actual, useWorkshopEstimateVersion: vi.fn(), fetchWorkshopEstimateSelectionQuote: vi.fn() }
})

const TASKS = [
  { key: '1', title: 'Bremsen', mandatory: true, declined: false },
  { key: '2', title: 'Ölwechsel', mandatory: false, declined: false },
]

function mockTasks(tasks: typeof TASKS) {
  vi.mocked(estimateApi.useWorkshopEstimateVersion).mockReturnValue({
    data: { tasks } as WorkshopEstimateVersionDetail,
  } as ReturnType<typeof estimateApi.useWorkshopEstimateVersion>)
}

const version = { id: 'v1', version: 1, total_gross: '216.00' } as WorkshopEstimateVersionSummary

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

beforeEach(() => mockTasks([]))

afterEach(cleanup)

/** Radix selects need pointer capture helpers that jsdom lacks. */
async function chooseChannel(label: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Kanal' }), { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: label }))
}

async function chooseDecision(label: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Entscheidung' }), { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: label }))
}

function renderDialog(onSubmit = vi.fn().mockResolvedValue(undefined)) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordEstimateDecisionDialog version={version} onSubmit={onSubmit} onClose={vi.fn()} />
    </QueryClientProvider>,
  )
  return onSubmit
}

const saveButton = () => screen.getByRole('button', { name: 'Bestätigung speichern' })

describe('RecordEstimateDecisionDialog counter confirmation (AUT-1931)', () => {
  beforeAll(() => {
    Element.prototype.hasPointerCapture = () => false
    Element.prototype.scrollIntoView = () => {}
  })

  it('marks the decision select as the dialog autofocus target (AUT-2533)', () => {
    renderDialog()
    expect(screen.getByRole('combobox', { name: 'Entscheidung' }).hasAttribute('data-dialog-autofocus')).toBe(true)
  })

  it('prefills the amount with a comma, and names the sent total and the reason when it differs (AUT-3881)', async () => {
    renderDialog()
    const amount = screen.getByLabelText('Betrag brutto (EUR)')
    expect(amount).toHaveProperty('value', '216,00')
    await chooseDecision('Angenommen')
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Kanal wählen')
    await chooseChannel('Telefon')

    fireEvent.change(amount, { target: { value: '600' } })
    expect(amount.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(/^Gesendet wurden .*216,00.*\.$/)).toBeTruthy()
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Betrag prüfen')
    expect(saveButton().getAttribute('aria-describedby')).toBe('decision-blocked')

    fireEvent.change(amount, { target: { value: '216' } })
    expect(screen.queryByText(/^Gesendet wurden/)).toBeNull()
    fireEvent.change(screen.getByLabelText('Notiz (Pflicht)'), { target: { value: 'Telefonisch bestätigt' } })
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    expect(saveButton()).toHaveProperty('disabled', false)
  })

  it('preselects no decision and keeps saving locked until one is chosen (AUT-3892)', async () => {
    renderDialog()
    expect(screen.getByRole('dialog', { name: /^Entscheidung des Kunden erfassen · Version 1 · .*216,00/ })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Entscheidung' }).textContent).toBe('Bitte wählen')
    await chooseChannel('Telefon')
    fireEvent.change(screen.getByLabelText('Notiz (Pflicht)'), { target: { value: 'Am Telefon' } })
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Entscheidung wählen')
    expect(saveButton()).toHaveProperty('disabled', true)

    await chooseDecision('Abgelehnt')
    expect(saveButton()).toHaveProperty('disabled', false)
  })

  it('keeps the note required and shows no customer fields for a phone decision', async () => {
    renderDialog()
    await chooseDecision('Angenommen')
    await chooseChannel('Telefon')
    expect(screen.queryByTestId('decision-counter-proof')).toBeNull()
    expect(screen.getByLabelText('Notiz (Pflicht)')).toBeTruthy()
    expect(saveButton()).toHaveProperty('disabled', true)
  })

  it('saves an in-person decision with the customer name and confirmation and no note', async () => {
    const onSubmit = renderDialog()
    await chooseDecision('Angenommen')
    await chooseChannel('Persönlich')
    expect(saveButton()).toHaveProperty('disabled', true)

    fireEvent.change(screen.getByLabelText('Name des Kunden'), { target: { value: ' Maria Muster ' } })
    expect(saveButton()).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('checkbox'))

    expect(screen.getByLabelText('Notiz (optional)')).toBeTruthy()
    expect(saveButton()).toHaveProperty('disabled', false)
    fireEvent.click(saveButton())

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    const body = onSubmit.mock.calls[0][0]
    expect(body).toMatchObject({
      channel: 'IN_PERSON',
      amount_quoted_gross: '216.00',
      customer_name: 'Maria Muster',
      customer_confirmed: true,
    })
    expect(body).not.toHaveProperty('note')
  })

  it('words the confirmation for a decline, not as an agreement', async () => {
    const onSubmit = renderDialog()
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Entscheidung' }), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Abgelehnt' }))
    await chooseChannel('Persönlich')
    expect(screen.getByText('Der Kunde lehnt den Kostenvoranschlag ab und bestätigt hier')).toBeTruthy()
    expect(screen.queryByText('Der Kunde stimmt dem Betrag zu und bestätigt hier')).toBeNull()
    fireEvent.change(screen.getByLabelText('Name des Kunden'), { target: { value: 'Maria Muster' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(saveButton())
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ decision: 'DECLINED', customer_name: 'Maria Muster' })
  })

  it('requires the note again for an in-person decision without the customer proof', async () => {
    const onSubmit = renderDialog()
    await chooseDecision('Angenommen')
    await chooseChannel('Persönlich')
    expect(screen.getByLabelText('Notiz (Pflicht)')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Notiz (Pflicht)'), { target: { value: 'Am Tresen zugestimmt' } })
    expect(saveButton()).toHaveProperty('disabled', false)

    fireEvent.change(screen.getByLabelText('Name des Kunden'), { target: { value: 'Maria Muster' } })
    expect(saveButton()).toHaveProperty('disabled', true)
    fireEvent.change(screen.getByLabelText('Name des Kunden'), { target: { value: '' } })
    expect(saveButton()).toHaveProperty('disabled', false)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('shows the refusal text when the server rejects the proof', async () => {
    const rejected = Object.assign(new Error('x'), {
      response: { data: { code: 'ESTIMATE_CUSTOMER_PROOF_CHANNEL' } },
    })
    renderDialog(vi.fn().mockRejectedValue(rejected))
    await chooseDecision('Angenommen')
    await chooseChannel('Persönlich')
    fireEvent.change(screen.getByLabelText('Name des Kunden'), { target: { value: 'Maria Muster' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(saveButton())
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Die Bestätigung am Gerät gibt es nur persönlich.'),
    )
  })
})

describe('RecordEstimateDecisionDialog task selection (AUT-3886)', () => {
  beforeAll(() => {
    Element.prototype.hasPointerCapture = () => false
    Element.prototype.scrollIntoView = () => {}
  })

  const amountField = () => screen.getByLabelText('Betrag brutto (EUR)') as HTMLInputElement

  it('quotes the amount of the ticked tasks and sends the declined ones', async () => {
    mockTasks(TASKS)
    vi.mocked(estimateApi.fetchWorkshopEstimateSelectionQuote).mockResolvedValue({
      total_net: '80.00',
      total_tax: '16.00',
      total_gross: '96.00',
    })
    const onSubmit = renderDialog()
    await chooseDecision('Angenommen')
    expect(screen.getByRole('checkbox', { name: /Bremsen/ })).toHaveProperty('disabled', true)

    fireEvent.click(screen.getByRole('checkbox', { name: 'Ölwechsel' }))
    await waitFor(() => expect(amountField().value).toBe('96,00'))
    await chooseChannel('Telefon')
    fireEvent.change(screen.getByLabelText('Notiz (Pflicht)'), { target: { value: 'Nur die Bremsen' } })
    fireEvent.click(saveButton())

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ amount_quoted_gross: '96.00', declined_task_keys: ['2'] })
  })

  it('says why it cannot save when no task is ticked', async () => {
    mockTasks(TASKS.map((task) => ({ ...task, mandatory: false })))
    vi.mocked(estimateApi.fetchWorkshopEstimateSelectionQuote).mockReturnValue(new Promise(() => {}))
    renderDialog()
    await chooseDecision('Angenommen')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ölwechsel' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Bremsen' }))
    await chooseChannel('Telefon')
    expect(screen.getByTestId('disabled-reason').textContent).toContain('Mindestens eine Arbeit wählen')
    expect(saveButton()).toHaveProperty('disabled', true)
  })

  it('goes back to the sent amount when the quote fails', async () => {
    mockTasks(TASKS)
    vi.mocked(estimateApi.fetchWorkshopEstimateSelectionQuote).mockRejectedValue(new Error('offline'))
    renderDialog()
    await chooseDecision('Angenommen')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ölwechsel' }))
    await waitFor(() => expect(amountField().value).toBe('216,00'))
    expect(screen.getByRole('checkbox', { name: 'Ölwechsel' }).getAttribute('aria-checked')).toBe('true')
  })
})
