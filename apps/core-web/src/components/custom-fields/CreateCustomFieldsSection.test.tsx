import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { FormProvider, useForm } from 'react-hook-form'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { CreateCustomFieldsSection } from './CreateCustomFieldsSection'

const mockUseAuthSession = vi.fn()
const mockUseCustomFieldDefinitions = vi.fn()

vi.mock('@/api/auth-session', () => ({ useAuthSession: () => mockUseAuthSession() }))
vi.mock('@/api/custom-fields', () => ({
  useCustomFieldDefinitions: (...args: unknown[]) => mockUseCustomFieldDefinitions(...args),
}))

const def = (over: Record<string, unknown>) => ({
  id: String(over.key),
  entity: 'VEHICLE',
  type: 'TEXT',
  options: null,
  purpose: 'p',
  archived: false,
  ...over,
})

function renderSection(onChange = vi.fn(), value?: Record<string, unknown>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreateCustomFieldsSection entity="VEHICLE" value={value} onChange={onChange} />
    </QueryClientProvider>,
  )
  return onChange
}

describe('CreateCustomFieldsSection', () => {
  afterEach(() => {
    cleanup()
    mockUseAuthSession.mockReset()
    mockUseCustomFieldDefinitions.mockReset()
  })

  it('shows nothing when the feature flag is off', () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: false } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [def({ key: 'a', label: 'Schlüsselnummer' })] })
    renderSection()
    expect(screen.queryByTestId('custom-fields-create-vehicle')).not.toBeInTheDocument()
  })

  it('shows nothing when no active definition exists (empty state)', () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [def({ key: 'a', label: 'Alt', archived: true })] })
    renderSection()
    expect(screen.queryByTestId('custom-fields-create-vehicle')).not.toBeInTheDocument()
  })

  it('AUT-4643: offers no input for a field with a reserved key', () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({
      data: [def({ key: 'mail_stop', label: 'Werbestopp', type: 'BOOLEAN', reserved_key: true })],
    })
    renderSection()
    expect(screen.queryByTestId('custom-fields-create-vehicle')).not.toBeInTheDocument()
  })

  it('emits typed values, leaves empty fields out and clears to undefined', () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({
      data: [
        def({ key: 'schluessel', label: 'Schlüsselnummer' }),
        def({ key: 'anzahl', label: 'Anzahl', type: 'NUMBER' }),
        def({ key: 'zweitschluessel', label: 'Zweitschlüssel', type: 'BOOLEAN' }),
      ],
    })
    const onChange = renderSection()
    fireEvent.change(screen.getByLabelText('Schlüsselnummer'), { target: { value: ' K-1 ' } })
    expect(onChange).toHaveBeenLastCalledWith({ schluessel: 'K-1' })
    fireEvent.change(screen.getByLabelText('Anzahl'), { target: { value: '2' } })
    expect(onChange).toHaveBeenLastCalledWith({ schluessel: 'K-1', anzahl: 2 })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Zweitschlüssel' }))
    expect(onChange).toHaveBeenLastCalledWith({ schluessel: 'K-1', anzahl: 2, zweitschluessel: true })
    fireEvent.change(screen.getByLabelText('Schlüsselnummer'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Anzahl'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Zweitschlüssel' }))
    expect(onChange).toHaveBeenLastCalledWith({ zweitschluessel: false })
  })

  it('starts with the values of a refused create', () => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [def({ key: 'schluessel', label: 'Schlüsselnummer' })] })
    renderSection(vi.fn(), { schluessel: 'K-9' })
    expect(screen.getByLabelText('Schlüsselnummer')).toHaveValue('K-9')
  })
})

describe('CreateCustomFieldsSection number fields in a form (AUT-3526)', () => {
  afterEach(() => {
    cleanup()
    mockUseAuthSession.mockReset()
    mockUseCustomFieldDefinitions.mockReset()
  })

  function Harness({ onSubmit }: { onSubmit: (values: unknown) => void }) {
    const form = useForm<{ custom_fields?: Record<string, unknown> }>()
    return (
      <FormProvider {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)}>
          <CreateCustomFieldsSection
            entity="CUSTOMER"
            value={form.watch('custom_fields')}
            onChange={(value) => form.setValue('custom_fields', value)}
          />
          <button type="submit">save</button>
        </form>
      </FormProvider>
    )
  }

  async function renderForm(language: 'de' | 'en' = 'de') {
    await changeUiLanguage(language)
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({ data: [def({ key: 'laenge', label: 'Länge', type: 'NUMBER' })] })
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    return { onSubmit, input: screen.getByLabelText('Länge') }
  }

  it.each([
    ['1.200', 1200],
    ['12,5', 12.5],
    ['1 200', 1200],
  ])('submits "%s" as %d', async (typed, expected) => {
    const { onSubmit, input } = await renderForm()
    fireEvent.change(input, { target: { value: typed } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0][0]).toEqual({ custom_fields: { laenge: expected } })
    expect(input).toHaveValue(typed)
  })

  it.each([
    ['de', 'abc', 'Länge: Zahl eingeben, z. B. 1.200 oder 12,5.'] as const,
    ['en', '1.200', 'Länge: 1200 or 1.2? Type it that way.'] as const,
  ])('asks at the field and does not submit (%s, "%s")', async (language, typed, question) => {
    try {
      const { onSubmit, input } = await renderForm(language)
      fireEvent.change(input, { target: { value: typed } })
      fireEvent.click(screen.getByRole('button', { name: 'save' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(question)
      expect(input).toHaveAttribute('aria-invalid', 'true')
      expect(onSubmit).not.toHaveBeenCalled()
    } finally {
      await changeUiLanguage('de')
    }
  })

  it('does not submit text, focuses the field and names it with an example', async () => {
    const { onSubmit, input } = await renderForm()
    fireEvent.change(input, { target: { value: 'abc' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Länge: Zahl eingeben, z. B. 1.200 oder 12,5.')
    await waitFor(() => expect(input).toHaveFocus())
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalled())
  })
})


describe('CreateCustomFieldsSection: field archived meanwhile (CF15)', () => {
  afterEach(() => {
    cleanup()
    mockUseAuthSession.mockReset()
    mockUseCustomFieldDefinitions.mockReset()
  })

  function Host({ onChange }: { onChange: (value: unknown) => void }) {
    return <CreateCustomFieldsSection entity="VEHICLE" onChange={onChange} />
  }

  it.each([
    ['another field stays', [def({ key: 'b', label: 'Bleibt' })], { b: 'zwei' }],
    ['no field is left', [], undefined],
  ])('drops the value of the archived field so the dialog can save (%s)', async (_case, remaining, expected) => {
    mockUseAuthSession.mockReturnValue({ data: { customFieldsEnabled: true } })
    mockUseCustomFieldDefinitions.mockReturnValue({
      data: [def({ key: 'a', label: 'Weg' }), def({ key: 'b', label: 'Bleibt' })],
    })
    const onChange = vi.fn()
    const client = new QueryClient()
    const view = (
      <QueryClientProvider client={client}>
        <Host onChange={onChange} />
      </QueryClientProvider>
    )
    const { rerender } = render(view)
    fireEvent.change(screen.getByLabelText('Weg'), { target: { value: 'eins' } })
    fireEvent.change(screen.getByLabelText('Bleibt'), { target: { value: 'zwei' } })

    mockUseCustomFieldDefinitions.mockReturnValue({ data: remaining })
    rerender(
      <QueryClientProvider client={client}>
        <Host onChange={onChange} />
      </QueryClientProvider>,
    )

    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expected))
    expect(screen.queryByLabelText('Weg')).not.toBeInTheDocument()
    if (remaining.length > 0) expect(screen.getByLabelText('Bleibt')).toHaveValue('zwei')
  })
})
