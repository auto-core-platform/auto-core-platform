import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { CustomFieldsSettingsTab } from './CustomFieldsSettingsTab'

const mockFetchJsonWithAuth = vi.fn()

vi.mock('@/api/api-error', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/api-error')>()
  return {
    ...actual,
    fetchJsonWithAuth: (...args: unknown[]) => mockFetchJsonWithAuth(...args),
  }
})

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <CustomFieldsSettingsTab />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// Keep in sync with locales/{de,en}/settings.json (customFields.dialog) and common.json (actions.save).
const dialogCopy = {
  de: {
    newField: 'Eigenes Feld',
    label: 'Bezeichnung',
    purpose: 'Zweckbindung (Pflichtfeld)',
    type: 'Feldtyp',
    selectOption: 'Auswahl',
    options: 'Auswahloptionen (eine pro Zeile)',
    save: 'Speichern',
  },
  en: {
    newField: 'Custom field',
    label: 'Label',
    purpose: 'Purpose (required)',
    type: 'Field type',
    selectOption: 'Select',
    options: 'Select options (one per line)',
    save: 'Save',
  },
} as const

type DialogLanguage = keyof typeof dialogCopy

function mockCreateRejects(error: unknown) {
  mockFetchJsonWithAuth.mockImplementation(
    async (_url: unknown, _fallback: unknown, init?: { method?: string }) => {
      if (init?.method === 'POST') throw error
      return []
    },
  )
}

function createdDefinitionPayload() {
  const createCall = mockFetchJsonWithAuth.mock.calls.find(
    (call) => (call[2] as { method?: string } | undefined)?.method === 'POST',
  )
  return JSON.parse((createCall?.[2] as { body: string }).body) as Record<string, unknown>
}

async function openCreateDialog(language: DialogLanguage = 'de') {
  const copy = dialogCopy[language]
  fireEvent.click(await screen.findByRole('button', { name: copy.newField }))
  return copy
}

async function selectSelectType(copy: (typeof dialogCopy)[DialogLanguage]) {
  fireEvent.click(screen.getByRole('combobox', { name: copy.type }))
  fireEvent.click(await screen.findByRole('option', { name: copy.selectOption }))
}

describe('CustomFieldsSettingsTab', () => {
  afterEach(() => {
    mockFetchJsonWithAuth.mockReset()
  })

  it('omits the top legal notice paragraph while keeping heading, actions, and existing definitions', async () => {
    mockFetchJsonWithAuth.mockResolvedValue([
      {
        id: 'def-1',
        entity: 'CUSTOMER',
        key: 'flottennummer',
        label: 'Flottennummer',
        type: 'TEXT',
        options: null,
        purpose: 'Flottenabrechnung',
        personal_data: true,
        retention_class: 'PARENT_OBJECT',
        archived: false,
        sort_order: 0,
        createdAt: '2026-11-24T00:00:00.000Z',
        updatedAt: '2026-11-24T00:00:00.000Z',
      },
    ])

    renderTab()

    expect(await screen.findByText('Flottennummer')).toBeInTheDocument()
    expect(screen.getByText('Flottenabrechnung')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Eigenes Feld/i })).toBeInTheDocument()
    expect(
      screen.queryByText(/Verantwortlicher für diese Felder/i),
    ).not.toBeInTheDocument()
  })

  it('shows vehicle personal-data review hint when personal_data is unchecked for VEHICLE', async () => {
    mockFetchJsonWithAuth.mockResolvedValue([])

    renderTab()

    fireEvent.click(await screen.findByRole('button', { name: 'Fahrzeuge' }))
    fireEvent.click(screen.getByRole('button', { name: /Eigenes Feld/i }))

    const checkbox = await screen.findByRole('checkbox', {
      name: /Personenbezogene Daten/i,
    })
    expect(checkbox).toBeChecked()
    fireEvent.click(checkbox)

    await waitFor(() => {
      expect(
        screen.getByText(/wirklich keinen Personenbezug hat/i),
      ).toBeInTheDocument()
    })
  })

  it('shows customer personal-data review hint when personal_data is unchecked for CUSTOMER', async () => {
    mockFetchJsonWithAuth.mockResolvedValue([])

    renderTab()

    fireEvent.click(await screen.findByRole('button', { name: /Eigenes Feld/i }))

    const checkbox = await screen.findByRole('checkbox', {
      name: /Personenbezogene Daten/i,
    })
    expect(checkbox).toBeChecked()
    fireEvent.click(checkbox)

    await waitFor(() => {
      expect(
        screen.getByText(/dieses Kundenfeld wirklich keinen Personenbezug hat/i),
      ).toBeInTheDocument()
    })
  })

  it('AUT-2191: sends searchable and show_as_column for a TEXT field and hides the search option for NUMBER', async () => {
    mockCreateRejects(new Error('stop'))
    renderTab()
    const copy = await openCreateDialog()
    fireEvent.change(screen.getByLabelText(copy.label), { target: { value: 'Schlüsselnummer' } })
    fireEvent.change(screen.getByLabelText(copy.purpose), { target: { value: 'Schlüssel' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'In Suche finden (Liste und Strg+K)' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Als Spalte anzeigen' }))
    fireEvent.click(screen.getByRole('button', { name: copy.save }))
    await waitFor(() => expect(createdDefinitionPayload()).toMatchObject({ searchable: true, show_as_column: true }))

    fireEvent.click(screen.getByRole('combobox', { name: copy.type }))
    fireEvent.click(await screen.findByRole('option', { name: 'Zahl' }))
    expect(screen.queryByRole('checkbox', { name: 'In Suche finden (Liste und Strg+K)' })).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Als Spalte anzeigen' })).toBeInTheDocument()
  })

  it('shows loadFailed message with retry button when loading definitions fails', async () => {
    mockFetchJsonWithAuth
      .mockRejectedValueOnce(new Error('HTTP 500'))
      .mockResolvedValueOnce([])

    renderTab()

    expect(
      await screen.findByText('Eigene Felder konnten nicht geladen werden.'),
    ).toBeInTheDocument()
    const retryButton = screen.getByRole('button', { name: /Erneut versuchen/i })
    fireEvent.click(retryButton)

    await waitFor(() => {
      expect(
        screen.getByText('Noch keine eigenen Felder angelegt.'),
      ).toBeInTheDocument()
    })
  })

  // AUT-1106: native `required` let the browser show an English tooltip in the
  // browser locale before the app's DE/EN validation could run.
  it.each([
    ['Bezeichnung'],
    ['Auswahloptionen (eine pro Zeile)'],
    ['Zweckbindung (Pflichtfeld)'],
  ])('AUT-1106: %s is not a native required control', async (fieldLabel) => {
    mockFetchJsonWithAuth.mockResolvedValue([])
    renderTab()
    const copy = await openCreateDialog()
    await selectSelectType(copy)

    expect(screen.getByLabelText(fieldLabel)).not.toBeRequired()
  })

  it.each([
    {
      variant: 'empty',
      language: 'de' as DialogLanguage,
      options: '',
      expected: 'Für ein Auswahlfeld muss mindestens eine Option angegeben werden.',
    },
    {
      variant: 'whitespace-only',
      language: 'de' as DialogLanguage,
      options: '   \n\t ',
      expected: 'Für ein Auswahlfeld muss mindestens eine Option angegeben werden.',
    },
    {
      variant: 'empty',
      language: 'en' as DialogLanguage,
      options: '',
      expected: 'Custom field select options required.',
    },
  ])(
    'AUT-1106: $variant SELECT options ($language) show the app alert and never create the field',
    async ({ language, options, expected }) => {
      if (language === 'en') await changeUiLanguage('en')
      mockCreateRejects({
        status: 422,
        data: {
          statusCode: 422,
          code: 'CUSTOM_FIELD_SELECT_OPTIONS_REQUIRED',
          message: 'SELECT custom fields require at least one option.',
        },
      })
      renderTab()
      const copy = await openCreateDialog(language)
      await selectSelectType(copy)
      fireEvent.change(screen.getByLabelText(copy.label), {
        target: { value: 'Flottennummer' },
      })
      fireEvent.change(screen.getByLabelText(copy.purpose), {
        target: { value: 'Flottenabrechnung' },
      })
      fireEvent.change(screen.getByLabelText(copy.options), {
        target: { value: options },
      })
      fireEvent.click(screen.getByRole('button', { name: copy.save }))

      expect(await screen.findByRole('alert')).toHaveTextContent(expected)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(createdDefinitionPayload().options).toEqual([])
    },
  )

  it('AUT-1106: empty purpose shows the localized purpose-required alert', async () => {
    mockCreateRejects({
      status: 422,
      data: {
        statusCode: 422,
        code: 'CUSTOM_FIELD_PURPOSE_REQUIRED',
        message: 'A purpose is required for custom fields.',
      },
    })
    renderTab()
    const copy = await openCreateDialog()
    fireEvent.change(screen.getByLabelText(copy.label), {
      target: { value: 'Flottennummer' },
    })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Für ein eigenes Feld muss ein Zweck angegeben werden.',
    )
  })

  it('AUT-1106: empty label shows the localized request-error alert', async () => {
    mockCreateRejects({
      status: 400,
      data: { statusCode: 400, code: 'HTTP_400', message: 'Bad Request' },
    })
    renderTab()
    const copy = await openCreateDialog()
    fireEvent.change(screen.getByLabelText(copy.purpose), {
      target: { value: 'Flottenabrechnung' },
    })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Die Anfrage konnte nicht verarbeitet werden.',
    )
  })

  it('AUT-1106: creates a SELECT field with one option per line and closes the dialog', async () => {
    mockFetchJsonWithAuth.mockImplementation(
      async (_url: unknown, _fallback: unknown, init?: { method?: string }) => {
        if (init?.method === 'POST') {
          return {
            id: 'def-new',
            entity: 'CUSTOMER',
            key: 'flottennummer',
            label: 'Flottennummer',
            type: 'SELECT',
            options: ['Option A', 'Option B'],
            purpose: 'Flottenabrechnung',
            personal_data: true,
            retention_class: 'PARENT_OBJECT',
            archived: false,
            sort_order: 0,
            createdAt: '2026-11-30T00:00:00.000Z',
            updatedAt: '2026-11-30T00:00:00.000Z',
          }
        }
        return []
      },
    )
    renderTab()
    const copy = await openCreateDialog()
    await selectSelectType(copy)
    fireEvent.change(screen.getByLabelText(copy.label), {
      target: { value: 'Flottennummer' },
    })
    fireEvent.change(screen.getByLabelText(copy.purpose), {
      target: { value: 'Flottenabrechnung' },
    })
    fireEvent.change(screen.getByLabelText(copy.options), {
      target: { value: 'Option A\nOption B' },
    })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(createdDefinitionPayload()).toMatchObject({
      entity: 'CUSTOMER',
      label: 'Flottennummer',
      type: 'SELECT',
      options: ['Option A', 'Option B'],
      purpose: 'Flottenabrechnung',
    })
  })

  it('AUT-1096: still shows the localized duplicate-key alert on CUSTOM_FIELD_KEY_CONFLICT', async () => {
    mockCreateRejects({
      status: 422,
      data: {
        statusCode: 422,
        code: 'CUSTOM_FIELD_KEY_CONFLICT',
        message: 'Custom field key conflict.',
      },
    })
    renderTab()
    const copy = await openCreateDialog()
    fireEvent.change(screen.getByLabelText(copy.label), {
      target: { value: 'Flottennummer' },
    })
    fireEvent.change(screen.getByLabelText(copy.purpose), {
      target: { value: 'Flottenabrechnung' },
    })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ein eigenes Feld mit diesem Schlüssel existiert für diesen Bereich bereits.',
    )
  })

  it('AUT-1111: creating a field still supports Art. 9 confirmation when required', async () => {
    let postCount = 0
    mockFetchJsonWithAuth.mockImplementation(
      async (_url: unknown, _fallback: unknown, init?: { method?: string }) => {
        if (init?.method === 'POST') {
          postCount += 1
          if (postCount === 1) {
            throw {
              status: 422,
              data: {
                statusCode: 422,
                code: 'CUSTOM_FIELD_ART9_CONFIRMATION_REQUIRED',
                message: 'Art. 9 confirmation required.',
              },
            }
          }
          return {
            id: 'def-art9',
            entity: 'CUSTOMER',
            key: 'gesundheits_hinweis',
            label: 'Sitzhinweis',
            type: 'TEXT',
            options: null,
            purpose: 'Sitzkomfort',
            personal_data: true,
            retention_class: 'PARENT_OBJECT',
            archived: false,
            sort_order: 0,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          }
        }
        return []
      },
    )

    renderTab()
    const copy = await openCreateDialog()
    fireEvent.change(screen.getByLabelText(copy.label), {
      target: { value: 'Sitzhinweis' },
    })
    fireEvent.change(screen.getByLabelText(copy.purpose), {
      target: { value: 'Sitzkomfort' },
    })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    const art9Checkbox = await screen.findByRole('checkbox', { name: /Art\. 9/i })
    fireEvent.click(art9Checkbox)
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    const postCalls = mockFetchJsonWithAuth.mock.calls.filter(
      (call) => (call[2] as { method?: string } | undefined)?.method === 'POST',
    )
    expect(postCalls).toHaveLength(2)
    expect(JSON.parse((postCalls[1]?.[2] as { body: string }).body)).toMatchObject({
      confirmNoArt9: true,
    })
  })

  const selectDefinition = {
    id: 'def-card',
    entity: 'CUSTOMER',
    key: 'kartentyp',
    label: 'Kartentyp',
    type: 'SELECT',
    options: ['Gold', 'Silber'],
    retired_options: null,
    purpose: 'Kundenbindung',
    personal_data: true,
    retention_class: 'PARENT_OBJECT',
    archived: false,
    searchable: false,
    show_as_column: false,
    sort_order: 0,
    version: 3,
  }

  function mockCardApi(usage: () => Promise<unknown>) {
    mockFetchJsonWithAuth.mockImplementation(async (url: string) =>
      url.endsWith('/usage') ? usage() : [selectDefinition],
    )
  }

  const patchBodies = () =>
    mockFetchJsonWithAuth.mock.calls
      .filter((call) => (call[2] as { method?: string } | undefined)?.method === 'PATCH')
      .map((call) => JSON.parse((call[2] as { body: string }).body) as Record<string, unknown>)

  async function removeGold() {
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText(dialogCopy.de.options), { target: { value: 'Silber' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
  }

  const goldInUse = async () => ({ total: 12, values: [{ value: 'Gold', count: 12 }] })

  it('AUT-3531: removing a used option names the count first and keeps the values by default', async () => {
    mockCardApi(goldInUse)
    await removeGold()

    expect(await screen.findByText('12 Kunden haben „Gold“.')).toBeInTheDocument()
    expect(patchBodies()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(patchBodies()).toHaveLength(1))
    expect(patchBodies()[0]).toMatchObject({ options: ['Silber'] })
    expect(patchBodies()[0]).not.toHaveProperty('option_replacements')
  })

  it('AUT-3531: choosing a new option sends the conversion', async () => {
    mockCardApi(goldInUse)
    await removeGold()

    fireEvent.change(await screen.findByRole('combobox', { name: 'Vorhandene Werte „Gold“' }), {
      target: { value: 'Silber' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() =>
      expect(patchBodies()[0]).toMatchObject({ option_replacements: [{ from: 'Gold', to: 'Silber' }] }),
    )
  })

  it('AUT-3531: a conversion done in batches is repeated until the old option is gone', async () => {
    let patchCount = 0
    mockFetchJsonWithAuth.mockImplementation(async (url: string, _fallback: unknown, init?: { method?: string }) => {
      if (url.endsWith('/usage')) return goldInUse()
      if (init?.method !== 'PATCH') return [selectDefinition]
      patchCount += 1
      return {
        ...selectDefinition,
        version: 3 + patchCount,
        options: patchCount < 3 ? ['Silber', 'Gold'] : ['Silber'],
      }
    })
    await removeGold()
    fireEvent.change(await screen.findByRole('combobox', { name: 'Vorhandene Werte „Gold“' }), {
      target: { value: 'Silber' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(patchBodies()).toHaveLength(3)
    // Each further batch builds on the version the previous one returned.
    expect(patchBodies().map((body) => body.version)).toEqual([3, 4, 5])
  })

  it('AUT-4281: a save retried after a failed batch builds on the version it already wrote', async () => {
    let patchCount = 0
    mockFetchJsonWithAuth.mockImplementation(async (url: string, _fallback: unknown, init?: { method?: string }) => {
      if (url.endsWith('/usage')) return goldInUse()
      if (init?.method !== 'PATCH') return [selectDefinition]
      patchCount += 1
      if (patchCount === 2) throw new Error('HTTP 500')
      return {
        ...selectDefinition,
        version: 3 + patchCount,
        options: patchCount === 1 ? ['Silber', 'Gold'] : ['Silber'],
      }
    })
    await removeGold()
    fireEvent.change(await screen.findByRole('combobox', { name: 'Vorhandene Werte „Gold“' }), {
      target: { value: 'Silber' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(patchBodies().map((body) => body.version)).toEqual([3, 4, 4])
  })

  it.each([
    { language: 'de' as DialogLanguage, edit: 'Bearbeiten', expected: 'Das Feld wurde inzwischen geändert. Bitte erneut öffnen.' },
    { language: 'en' as DialogLanguage, edit: 'Edit', expected: 'The field was changed in the meantime. Open it again.' },
  ])('AUT-4281: a save based on an old version keeps the input and says why ($language)', async ({ language, edit, expected }) => {
    if (language === 'en') await changeUiLanguage('en')
    mockFetchJsonWithAuth.mockImplementation(async (_url: string, _fallback: unknown, init?: { method?: string }) => {
      if (init?.method === 'PATCH') {
        throw { status: 409, data: { statusCode: 409, code: 'CUSTOM_FIELD_VERSION_CONFLICT', message: 'Changed.' } }
      }
      return [selectDefinition]
    })
    renderTab()
    const copy = dialogCopy[language]
    fireEvent.click(await screen.findByRole('button', { name: edit }))
    fireEvent.change(screen.getByLabelText(copy.label), { target: { value: 'Kartenart' } })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    expect(await screen.findByRole('alert')).toHaveTextContent(expected)
    expect(screen.getByLabelText(copy.label)).toHaveValue('Kartenart')
    expect(patchBodies()[0]).toMatchObject({ version: 3, label: 'Kartenart' })
  })

  it('AUT-3531: removing an unused option saves without a question', async () => {
    mockCardApi(async () => ({ total: 0, values: [] }))
    await removeGold()

    await waitFor(() => expect(patchBodies()).toHaveLength(1))
    expect(screen.queryByTestId('option-removal-question')).not.toBeInTheDocument()
  })

  it('AUT-3531: a failed count is shown and nothing is saved', async () => {
    mockCardApi(async () => {
      throw { status: 500, data: { statusCode: 500, message: 'boom' } }
    })
    await removeGold()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(patchBodies()).toHaveLength(0)
  })

  it('AUT-3531: archiving names the affected records and archives only after confirming', async () => {
    mockCardApi(goldInUse)
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Archivieren' }))

    expect(
      await screen.findByText('12 Kunden haben einen Wert. Er wird ausgeblendet, nicht gelöscht.'),
    ).toBeInTheDocument()
    expect(patchBodies()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Archivieren' }))

    await waitFor(() => expect(patchBodies()).toEqual([{ archived: true, version: 3 }]))
  })

  it('AUT-3531: archiving stays blocked with a reason when the count cannot be loaded', async () => {
    mockCardApi(async () => {
      throw new Error('HTTP 500')
    })
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Archivieren' }))

    expect(await screen.findByText('Anzahl konnte nicht geladen werden.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Archivieren' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(patchBodies()).toHaveLength(0)
  })

  it.each(['Reifen (Winter)', '2. Schlüssel', 'Größe/Maß', 'ÖBB Nr.', 'Señor-Code', '123'])(
    'AUT-3529: sends the name %s without a key, so the server derives it',
    async (name) => {
      mockFetchJsonWithAuth.mockResolvedValue([])
      renderTab()
      const copy = await openCreateDialog()
      fireEvent.change(screen.getByLabelText(copy.label), { target: { value: name } })
      fireEvent.change(screen.getByLabelText(copy.purpose), { target: { value: 'Werkstatt' } })
      fireEvent.click(screen.getByRole('button', { name: copy.save }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(createdDefinitionPayload()).toMatchObject({ label: name })
      expect(createdDefinitionPayload()).not.toHaveProperty('key')
    },
  )

  it.each([
    {
      language: 'de' as DialogLanguage,
      section: 'Für Schnittstellen',
      key: 'Schlüssel',
      expected: 'Schlüssel: nur a–z, 0–9 und _, beginnend mit einem Buchstaben (max. 64 Zeichen).',
    },
    {
      language: 'en' as DialogLanguage,
      section: 'For interfaces',
      key: 'Key',
      expected: 'Key: use only a–z, 0–9 and _, starting with a letter (max. 64 characters).',
    },
  ])('AUT-3529: an invalid typed key is explained at the key field ($language)', async (text) => {
    if (text.language === 'en') await changeUiLanguage('en')
    mockCreateRejects({
      status: 422,
      data: { statusCode: 422, code: 'CUSTOM_FIELD_KEY_INVALID', message: 'Invalid key.' },
    })
    renderTab()
    const copy = await openCreateDialog(text.language)
    const section = screen.getByText(text.section).closest('details')
    expect(section).not.toHaveAttribute('open')

    fireEvent.change(screen.getByLabelText(copy.label), { target: { value: 'Reifen' } })
    fireEvent.change(screen.getByLabelText(copy.purpose), { target: { value: 'Lager' } })
    fireEvent.change(screen.getByLabelText(text.key), { target: { value: '2_reifen' } })
    fireEvent.click(screen.getByRole('button', { name: copy.save }))

    expect(await screen.findByRole('alert')).toHaveTextContent(text.expected)
    expect(screen.getByLabelText(text.key)).toHaveAccessibleDescription(text.expected)
    expect(screen.getByLabelText(text.key)).toHaveAttribute('aria-invalid', 'true')
    expect(section).toHaveAttribute('open')

    fireEvent.change(screen.getByLabelText(text.key), { target: { value: 'reifen' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('AUT-3529: the key cannot be changed after creation', async () => {
    mockFetchJsonWithAuth.mockResolvedValue([
      {
        id: 'def-1',
        entity: 'CUSTOMER',
        key: 'reifen_winter',
        label: 'Reifen (Winter)',
        type: 'TEXT',
        options: null,
        purpose: 'Lager',
        personal_data: true,
        retention_class: 'PARENT_OBJECT',
        archived: false,
        sort_order: 0,
      },
    ])
    renderTab()
    fireEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByText('Für Schnittstellen')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Schlüssel')).not.toBeInTheDocument()
  })

})

