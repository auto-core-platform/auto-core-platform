import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { components } from '@/api/generated/openapi'
import { HidePickerlDialog } from './HidePickerlDialog'
import { buildPickerlDueQueryParams, mapPickerlDueRow } from './pickerl-due-columns'

vi.mock('@/api/vehicles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/vehicles')>()
  return {
    ...actual,
    useHidePickerlVehicle: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})

const vehicle = {
  id: 'v1',
  make: 'VW',
  model: 'Golf',
  plate: 'W-PK01',
  pickerl_due: { status: 'OVERDUE', due_month: '2019-03' },
} as unknown as components['schemas']['VehicleResponseDto']

describe('Pickerl hide (AUT-1810)', () => {
  it('maps the hidden info of a vehicle and leaves it null for active rows', () => {
    expect(mapPickerlDueRow(vehicle, '—').hidden).toBeNull()

    const row = mapPickerlDueRow(
      {
        ...vehicle,
        pickerl_hidden: {
          reason: 'DEREGISTERED',
          note: 'abgemeldet',
          hidden_at: '2026-12-09T10:00:00.000Z',
          hidden_by: 'Max Berater',
        },
      },
      '—',
    )

    expect(row.hidden).toMatchObject({ reason: 'DEREGISTERED', note: 'abgemeldet', hiddenBy: 'Max Berater' })
  })

  it('sends hidden=only only for the Ausgeblendet view', () => {
    expect(buildPickerlDueQueryParams({}, []).hidden).toBeUndefined()
    expect(buildPickerlDueQueryParams({}, [{ id: 'hidden', value: 'only' }]).hidden).toBe('only')
  })

  it('keeps the submit disabled until a reason is chosen', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <HidePickerlDialog vehicleId="v1" plate="W-PK01" open onOpenChange={() => {}} />
      </QueryClientProvider>,
    )

    expect(screen.getByRole('button', { name: 'Ausblenden' })).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Grund' })).toBeInTheDocument()
  })
})
