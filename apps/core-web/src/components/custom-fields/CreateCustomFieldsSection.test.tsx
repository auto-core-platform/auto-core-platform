import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
