import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { CustomFieldsSettingsTab } from './CustomFieldsSettingsTab'

const mockFetchJsonWithAuth = vi.fn()

vi.mock('@/api/api-error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/api-error')>()
  return { ...actual, fetchJsonWithAuth: (...args: unknown[]) => mockFetchJsonWithAuth(...args) }
})

const definition = (over: Record<string, unknown> = {}) => ({
  id: 'def-1',
  entity: 'VEHICLE',
  key: 'flotte',
  label: 'Flottennummer',
  type: 'TEXT',
  options: null,
  purpose: 'Abrechnung',
  personal_data: true,
  retention_class: 'PARENT_OBJECT',
  archived: false,
  searchable: false,
  show_as_column: false,
  sort_order: 0,
  print_on_invoice: false,
  label_en: null,
  option_labels_en: null,
  version: 1,
  ...over,
})

type Write = { method: string; body: Record<string, unknown> }

/** Serves the list and answers each write with the next entry: a thrown refusal or the saved definition. */
function serve(list: () => unknown[], answers: Array<{ refuse?: unknown; saved?: unknown }> = []) {
  const writes: Write[] = []
  mockFetchJsonWithAuth.mockImplementation(async (_url: string, _fallback: string, init?: { method?: string; body?: string }) => {
    if (!init?.method) return list()
    writes.push({ method: init.method, body: JSON.parse(init.body ?? '{}') })
    const answer = answers[writes.length - 1]
    if (answer?.refuse) throw answer.refuse
    return answer?.saved ?? definition()
  })
  return writes
}

const refusal = (status: number, body: Record<string, unknown>) => ({ status, data: { statusCode: status, ...body } })

function renderTab() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CustomFieldsSettingsTab />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function openEdit(entityButton: string) {
  renderTab()
  fireEvent.click(await screen.findByRole('button', { name: entityButton }))
  fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
  return screen.findByRole('dialog')
}

const save = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Speichern' })
const print = (dialog: HTMLElement) => within(dialog).getByRole('checkbox', { name: 'Auf Rechnungen drucken' })

describe('Custom field settings: orders, print option and English texts (AUT-4284)', () => {
  afterEach(async () => {
    mockFetchJsonWithAuth.mockReset()
    await changeUiLanguage('de')
  })

  it('creates a workshop order field with print option and English label, without list options', async () => {
    const writes = serve(() => [])
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Aufträge' }))
    fireEvent.click(screen.getByRole('button', { name: /Eigenes Feld/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('checkbox', { name: 'Als Spalte anzeigen' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('checkbox', { name: /In Suche finden/ })).not.toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText('Bezeichnung'), { target: { value: 'Freigabe' } })
    fireEvent.change(within(dialog).getByLabelText('Englische Bezeichnung (optional)'), { target: { value: ' Approval ' } })
    fireEvent.change(within(dialog).getByLabelText('Zweckbindung (Pflichtfeld)'), { target: { value: 'Rechnung' } })
    expect(within(dialog).queryByTestId('cf-print-retention')).not.toBeInTheDocument()
    fireEvent.click(print(dialog))
    expect(within(dialog).getByTestId('cf-print-retention')).toHaveTextContent('gesetzliche Frist')
    fireEvent.click(save(dialog))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(writes[0].body).toMatchObject({
      entity: 'WORKSHOP_ORDER',
      label_en: 'Approval',
      print_on_invoice: true,
      searchable: false,
      show_as_column: false,
    })
  })

  it('names the order review hint for a field without personal data', async () => {
    serve(() => [])
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Aufträge' }))
    fireEvent.click(screen.getByRole('button', { name: /Eigenes Feld/ }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /Personenbezogene Daten/ }))
    expect(screen.getByText(/dieses Auftragsfeld wirklich keinen Personenbezug hat/)).toBeInTheDocument()
  })

  it('saves the English label of each select option and drops an emptied one', async () => {
    const select = definition({
      entity: 'CUSTOMER',
      type: 'SELECT',
      options: ['Gold', 'Silber'],
      option_labels_en: { Gold: 'Gold card', Silber: 'Silver' },
    })
    const writes = serve(() => [select])
    const dialog = await openEdit('Kunden')
    expect(within(dialog).getByLabelText('Englisch für „Silber“')).toHaveValue('Silver')
    fireEvent.change(within(dialog).getByLabelText('Englisch für „Silber“'), { target: { value: '' } })
    fireEvent.click(save(dialog))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].body).toMatchObject({ option_labels_en: { Gold: 'Gold card' }, print_on_invoice: false, label_en: null })
  })

  it.each([
    ['Werte behalten und drucken', 'KEEP'],
    ['Alle Werte leeren', 'CLEAR'],
  ])('asks before printing a vehicle field with values and sends the choice "%s"', async (choice, sent) => {
    const writes = serve(
      () => [definition()],
      [{ refuse: refusal(422, { code: 'CUSTOM_FIELD_PRINT_CHOICE_REQUIRED', params: { count: '3' } }) }],
    )
    const dialog = await openEdit('Fahrzeuge')
    fireEvent.click(print(dialog))
    fireEvent.click(save(dialog))

    const question = await within(dialog).findByTestId('cf-print-choice')
    expect(question).toHaveTextContent('3 Fahrzeuge haben einen Wert. Er kann von einem früheren Halter stammen.')
    expect(save(dialog)).toBeDisabled()
    expect(within(dialog).getByText('Behalten oder leeren wählen.')).toBeInTheDocument()
    expect(writes[0].body).not.toHaveProperty('print_existing_values')

    fireEvent.click(within(question).getByRole('radio', { name: choice }))
    fireEvent.click(save(dialog))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(writes[1].body).toMatchObject({ print_on_invoice: true, print_existing_values: sent, version: 1 })
  })

  it('withdraws the question when printing is switched off again', async () => {
    const writes = serve(
      () => [definition()],
      [{ refuse: refusal(422, { code: 'CUSTOM_FIELD_PRINT_CHOICE_REQUIRED', params: { count: '1' } }) }],
    )
    const dialog = await openEdit('Fahrzeuge')
    fireEvent.click(print(dialog))
    fireEvent.click(save(dialog))
    await within(dialog).findByTestId('cf-print-choice')
    fireEvent.click(print(dialog))
    expect(within(dialog).queryByTestId('cf-print-choice')).not.toBeInTheDocument()
    fireEvent.click(save(dialog))
    await waitFor(() => expect(writes).toHaveLength(2))
    expect(writes[1].body).toMatchObject({ print_on_invoice: false })
    expect(writes[1].body).not.toHaveProperty('print_existing_values')
  })

  it('links the records whose characters the invoice cannot print', async () => {
    serve(
      () => [definition()],
      [
        {
          refuse: refusal(422, {
            code: 'CUSTOM_FIELD_PRINT_UNSUPPORTED_CHARACTERS',
            params: { count: '3', entity: 'VEHICLE' },
            printTexts: ['label_en'],
            printRecords: [{ id: 'v-1' }, { id: 'v-2' }],
          }),
        },
      ],
    )
    const dialog = await openEdit('Fahrzeuge')
    fireEvent.click(print(dialog))
    fireEvent.click(save(dialog))

    const records = await within(dialog).findByTestId('cf-print-unsupported')
    expect(records).toHaveTextContent('Nicht druckbare Zeichen in: Englische Bezeichnung')
    expect(within(records).getByRole('link', { name: 'Fahrzeug 1 öffnen' })).toHaveAttribute('href', '/vehicles/v-1')
    expect(within(records).getByRole('link', { name: 'Fahrzeug 2 öffnen' })).toHaveAttribute('href', '/vehicles/v-2')
    expect(records).toHaveTextContent('1 weiterer Datensatz.')
    expect(print(dialog)).toBeChecked()
  })

  it('keeps the input after a version conflict and, reloaded, keeps the change of the other admin', async () => {
    let stored = definition()
    const writes = serve(
      () => [stored],
      [{ refuse: refusal(409, { code: 'CUSTOM_FIELD_VERSION_CONFLICT', message: 'changed' }) }],
    )
    const dialog = await openEdit('Fahrzeuge')
    fireEvent.change(within(dialog).getByLabelText('Bezeichnung'), { target: { value: 'Flotte neu' } })
    stored = definition({ purpose: 'Fuhrpark', version: 2 })
    fireEvent.click(save(dialog))

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Neu laden' }))
    await waitFor(() => expect(within(dialog).getByLabelText('Zweckbindung (Pflichtfeld)')).toHaveValue('Fuhrpark'))
    expect(within(dialog).getByLabelText('Bezeichnung')).toHaveValue('Flotte neu')
    expect(within(dialog).queryByRole('button', { name: 'Neu laden' })).not.toBeInTheDocument()

    fireEvent.click(save(dialog))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(writes[1].body).toMatchObject({ label: 'Flotte neu', purpose: 'Fuhrpark', version: 2 })
  })

  it('shows the new texts in English', async () => {
    await changeUiLanguage('en')
    serve(() => [])
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Orders' }))
    fireEvent.click(screen.getByRole('button', { name: /Custom field/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('English label (optional)')).toBeInTheDocument()
    expect(within(dialog).getByRole('checkbox', { name: 'Print on invoices' })).toBeInTheDocument()
  })
})
