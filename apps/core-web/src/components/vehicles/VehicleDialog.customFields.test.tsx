import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { VehicleDialog } from './VehicleDialog'

vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { customFieldsEnabled: true } }),
}))
vi.mock('@/api/custom-fields', () => ({
  useCustomFieldDefinitions: () => ({
    data: [
      { id: 'd1', key: 'schluessel', label: 'Schlüsselnummer', type: 'TEXT', archived: false, purpose: 'p' },
      { id: 'd2', key: 'stellplatz', label: 'Stellplatz', type: 'TEXT', archived: false, purpose: 'p' },
    ],
  }),
}))

describe('VehicleDialog custom fields on a reopened refused create', () => {
  it('shows the draft values and keeps the others when one is edited', async () => {
    const onCreate = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <VehicleDialog
            open
            onCreate={onCreate}
            draft={{
              payload: { make: 'VW', model: 'Golf', year: 2018, custom_fields: { schluessel: 'K-1', stellplatz: 'B4' } },
              customer: null,
              error: new Error('refused'),
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.getByLabelText('Schlüsselnummer')).toHaveValue('K-1'))
    expect(screen.getByLabelText('Stellplatz')).toHaveValue('B4')
    fireEvent.change(screen.getByLabelText('Stellplatz'), { target: { value: 'C2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fahrzeug anlegen' }))
    await waitFor(() => expect(onCreate).toHaveBeenCalled())
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({ custom_fields: { schluessel: 'K-1', stellplatz: 'C2' } }),
      null,
    )
  })
})
