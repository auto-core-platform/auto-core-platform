import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { changeUiLanguage } from '@/lib/i18n'
import { CustomFieldsSection } from './CustomFieldsSection'

const mockUseAuthSession = vi.fn()
const mockUseCustomFieldDefinitions = vi.fn()

const mockUseAccess = vi.fn()
vi.mock('@/access/use-access', () => ({ useAccess: () => mockUseAccess() }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => mockUseAuthSession(),
}))

vi.mock('@/api/custom-fields', () => ({
  useCustomFieldDefinitions: (...args: unknown[]) =>
    mockUseCustomFieldDefinitions(...args),
}))

function renderSection(props: {
  values?: Record<string, unknown>
  onSaveField?: (key: string, value: string | number | boolean | null) => Promise<unknown>
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <CustomFieldsSection
        entity="CUSTOMER"
        values={props.values ?? {}}
        onSaveField={props.onSaveField ?? vi.fn().mockResolvedValue(undefined)}
      />
    </QueryClientProvider>,
  )
}

describe('CustomFieldsSection', () => {
  beforeEach(() => {
    mockUseAccess.mockReturnValue(accessForRole('OWNER'))
  })

  afterEach(() => {
    mockUseAuthSession.mockReset()
    mockUseCustomFieldDefinitions.mockReset()
  })

  it('hides custom fields section when feature flag is OFF', () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: false } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [] })

    renderSection({})
    expect(screen.queryByTestId('custom-fields-section-customer')).not.toBeInTheDocument()
  })

  it('renders active custom fields and saves inline edit when flag is ON', async () => {
    const onSaveField = vi.fn().mockResolvedValue(undefined)
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({
      data: [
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
        },
      ],
    })

    renderSection({ values: { flottennummer: 'FL-10' }, onSaveField })

    expect(screen.getByTestId('custom-fields-section-customer')).toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: 'FL-10' })
    fireEvent.click(trigger)

    const input = await screen.findByRole('textbox', { name: 'Flottennummer' })
    fireEvent.change(input, { target: { value: 'FL-99' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(onSaveField.mock.calls.at(-1)?.slice(0, 2)).toEqual(['flottennummer', 'FL-99'])
    })
  })

  const dateDef = {
    id: 'def-date',
    entity: 'CUSTOMER',
    key: 'leasing_ende',
    label: 'Leasing-Ende',
    type: 'DATE',
    options: null,
    purpose: 'Leasing',
    personal_data: false,
    retention_class: 'PARENT_OBJECT',
    archived: false,
    sort_order: 0,
  }

  it('shows DATE values as TT.MM.JJJJ and saves a typed date as ISO', async () => {
    const onSaveField = vi.fn().mockResolvedValue(undefined)
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [dateDef] })

    renderSection({ values: { leasing_ende: '2026-06-01' }, onSaveField })

    const input = screen.getByRole('textbox', { name: 'Leasing-Ende' })
    expect(input).toHaveValue('01.06.2026')
    fireEvent.change(input, { target: { value: '31.12.2027' } })
    await waitFor(() => expect(onSaveField.mock.calls.at(-1)?.slice(0, 2)).toEqual(['leasing_ende', '2027-12-31']))
  })

  it('marks an invalid DATE as field error and does not save it', () => {
    const onSaveField = vi.fn().mockResolvedValue(undefined)
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [dateDef] })

    renderSection({ values: {}, onSaveField })

    const input = screen.getByRole('textbox', { name: 'Leasing-Ende' })
    expect(input).toHaveValue('')
    fireEvent.change(input, { target: { value: '31.02.2027' } })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(onSaveField).not.toHaveBeenCalled()
  })

  it('clears a DATE by saving null', async () => {
    const onSaveField = vi.fn().mockResolvedValue(undefined)
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [dateDef] })

    renderSection({ values: { leasing_ende: '2026-06-01' }, onSaveField })

    fireEvent.change(screen.getByRole('textbox', { name: 'Leasing-Ende' }), { target: { value: '' } })
    await waitFor(() => expect(onSaveField.mock.calls.at(-1)?.slice(0, 2)).toEqual(['leasing_ende', null]))
  })

  it('renders nothing for ACCOUNTING although the flag is ON (AUT-2748)', () => {
    mockUseAccess.mockReturnValue(accessForRole('ACCOUNTING'))
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [], isLoading: false })
    const { container } = renderSection({})
    expect(container).toBeEmptyDOMElement()
    expect(mockUseCustomFieldDefinitions).not.toHaveBeenCalled()
  })

  const numberDef = { ...dateDef, id: 'def-number', key: 'laenge', label: 'Länge', type: 'NUMBER' }

  async function editNumber(current: unknown, typed: string, language: 'de' | 'en' = 'de') {
    const onSaveField = vi.fn().mockResolvedValue(undefined)
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [numberDef] })
    await changeUiLanguage(language)
    renderSection({ values: current === undefined ? {} : { laenge: current }, onSaveField })
    fireEvent.click(screen.getByRole('button'))
    const input = await screen.findByRole('textbox', { name: 'Länge' })
    fireEvent.change(input, { target: { value: typed } })
    fireEvent.keyDown(input, { key: 'Enter' })
    return { input, onSaveField }
  }

  it.each([
    ['1.200', 1200],
    ['1.200,50', 1200.5],
    ['12,5', 12.5],
    ['12.5', 12.5],
    ['1 200', 1200],
  ])('saves "%s" in a NUMBER field as %d', async (typed, expected) => {
    const { onSaveField } = await editNumber(undefined, typed)
    await waitFor(() => expect(onSaveField.mock.calls.at(-1)?.slice(0, 2)).toEqual(['laenge', expected]))
  })

  it('refuses text in a NUMBER field with the field name and an example', async () => {
    const { input, onSaveField } = await editNumber(undefined, 'abc')
    expect(await screen.findByRole('alert')).toHaveTextContent('Länge: Zahl eingeben, z. B. 1.200 oder 12,5.')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(onSaveField).not.toHaveBeenCalled()
  })

  it('asks at the field about "1.200" in the English UI and keeps the stored value', async () => {
    try {
      const { input, onSaveField } = await editNumber(12.5, '1.200', 'en')
      expect(await screen.findByRole('alert')).toHaveTextContent('Länge: 1200 or 1.2? Type it that way.')
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(input).toHaveValue('1.200')
      expect(onSaveField).not.toHaveBeenCalled()
    } finally {
      await changeUiLanguage('de')
    }
  })

  it('clears a NUMBER field by saving null', async () => {
    const { onSaveField } = await editNumber(12.5, ' ')
    await waitFor(() => expect(onSaveField.mock.calls.at(-1)?.slice(0, 2)).toEqual(['laenge', null]))
  })

  it('shows a stored NUMBER in German format and edits it without grouping', async () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [numberDef] })
    await changeUiLanguage('de')
    renderSection({ values: { laenge: 1200.5 } })
    fireEvent.click(screen.getByRole('button', { name: '1.200,5' }))
    expect(await screen.findByRole('textbox', { name: 'Länge' })).toHaveValue('1200,5')
  })

  it('AUT-4643: offers no input for a field with a reserved key, so nothing is reported as saved', () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({
      data: [
        { ...dateDef, id: 'def-stop', key: 'mail_stop', label: 'Werbestopp', type: 'BOOLEAN', reserved_key: true },
        { ...dateDef, reserved_key: false },
      ],
    })

    renderSection({ values: { mail_stop: true } })

    expect(screen.queryByRole('checkbox', { name: 'Werbestopp' })).not.toBeInTheDocument()
    expect(screen.queryByText('Werbestopp')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Leasing-Ende' })).toBeInTheDocument()
  })

  it('AUT-3531: keeps a value whose option was removed visible and marks it', () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({
      data: [
        { id: 'def-card', entity: 'CUSTOMER', key: 'kartentyp', label: 'Kartentyp', type: 'SELECT', options: ['Silber'], archived: false },
      ],
    })

    renderSection({ values: { kartentyp: 'Gold' } })

    expect(screen.getByRole('combobox', { name: 'Kartentyp' })).toHaveTextContent('Gold (nicht mehr wählbar)')
  })
})

