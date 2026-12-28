import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { WorkshopEstimateOverrunWarning } from '@/api/workshop-estimates'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { RecordOverrunNoticeDialog } from './RecordOverrunNoticeDialog'

const warning = { approved_total_gross: '323.88', current_total_gross: '611.88' } as WorkshopEstimateOverrunWarning

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
})

afterEach(async () => {
  cleanup()
  await changeUiLanguage('de')
})

async function choose(name: string, option: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name }), { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

function renderDialog(onSubmit = vi.fn().mockResolvedValue(undefined)) {
  render(<RecordOverrunNoticeDialog warning={warning} onSubmit={onSubmit} onClose={vi.fn()} />)
  return onSubmit
}

const reason = () => screen.queryByTestId('disabled-reason')?.textContent ?? null

describe('RecordOverrunNoticeDialog (AUT-3881)', () => {
  it('prefills the current total with a comma and says why saving is locked, step by step', async () => {
    const onSubmit = renderDialog()
    const amount = screen.getByLabelText('Betrag brutto (EUR)')
    const save = screen.getByRole('button', { name: 'Mitteilung speichern' })
    expect(amount).toHaveProperty('value', '611,88')
    expect(reason()).toBe('Kanal wählen')
    await choose('Kanal', 'Telefon')
    expect(reason()).toBe('Reaktion wählen')
    await choose('Reaktion des Kunden', 'Zugestimmt')
    expect(reason()).toBe('Notiz ergänzen (mind. 3 Zeichen)')
    fireEvent.change(screen.getByLabelText('Notiz (Pflicht)'), { target: { value: 'Kunde stimmt zu' } })
    expect(reason()).toBeNull()

    fireEvent.change(amount, { target: { value: '600' } })
    expect(screen.getByText(/^Aktuell sind es .*611,88.*\.$/)).toBeTruthy()
    expect(screen.queryByText('Muss dem aktuellen Auftragsbetrag entsprechen.')).toBeNull()
    expect(amount.getAttribute('aria-invalid')).toBe('true')
    expect(reason()).toBe('Betrag prüfen')
    expect(save).toHaveProperty('disabled', true)

    fireEvent.change(amount, { target: { value: '611,88' } })
    expect(screen.getByText('Muss dem aktuellen Auftragsbetrag entsprechen.')).toBeTruthy()
    fireEvent.click(save)
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ amount_quoted_gross: '611.88' })))
  })

  it('names the current total and the reason in English', async () => {
    await changeUiLanguage('en')
    renderDialog()
    fireEvent.change(screen.getByLabelText('Gross amount (EUR)'), { target: { value: '600' } })
    expect(screen.getByText(/^The current total is .*611[.,]88.*\.$/)).toBeTruthy()
    expect(reason()).toBe('Choose a channel')
  })

  it('shows the server refusal when the total moved while the dialog was open', async () => {
    const rejected = Object.assign(new Error('x'), { response: { data: { code: 'OVERRUN_AMOUNT_MISMATCH' } } })
    renderDialog(vi.fn().mockRejectedValue(rejected))
    await choose('Kanal', 'Telefon')
    await choose('Reaktion des Kunden', 'Zugestimmt')
    fireEvent.change(screen.getByLabelText('Notiz (Pflicht)'), { target: { value: 'Kunde stimmt zu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mitteilung speichern' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Der Betrag stimmt nicht mit dem aktuellen Auftragsbetrag überein.'),
    )
  })
})
