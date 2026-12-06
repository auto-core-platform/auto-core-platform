import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as inspectionApi from '@/api/vehicle-inspection-records'
import type { PickerlNextSuggestion } from './pickerl-suggestion'
import { RecordPickerlDialog } from './RecordPickerlDialog'

vi.mock('@/api/vehicle-inspection-records')

let vehicleDetail: unknown
vi.mock('@/api/vehicles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/vehicles')>()
  return {
    ...actual,
    vehicleDetailQueryOptions: (id: string) => ({
      queryKey: ['vehicle-detail-test', id],
      queryFn: async () => vehicleDetail,
    }),
  }
})

function suggestion(overrides: Partial<PickerlNextSuggestion> = {}): PickerlNextSuggestion {
  return {
    inspected_on: '2026-12-06',
    year: 2027,
    month: 12,
    reason: 'ANNUAL_BY_VEHICLE_AGE',
    interval_years: 1,
    annual_from_age_years: 5,
    ...overrides,
  }
}

function renderDialog(initialInspectedOn = '2026-12-06') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RecordPickerlDialog
        vehicleId='vehicle-1'
        open
        initialInspectedOn={initialInspectedOn}
        onOpenChange={vi.fn()}
      />
    </QueryClientProvider>,
  )
}

describe('RecordPickerlDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vehicleDetail = { pickerl_due: { next_suggestion: null } }
    vi.mocked(inspectionApi.useCreateVehicleInspectionRecord).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as never)
  })

  it('prefills the inspection date supplied after task completion', () => {
    renderDialog('2020-01-02')

    expect(screen.getByLabelText('Begutachtet am')).toHaveValue('2020-01-02')
  })

  it('prefills year + 1 and the reason for an old vehicle', async () => {
    vehicleDetail = { pickerl_due: { next_suggestion: suggestion() } }
    renderDialog()

    await waitFor(() => expect(screen.getByLabelText('Plakette Fälligkeit Jahr')).toHaveValue(2027))
    expect(screen.getByLabelText('Monat (1–12)')).toHaveValue(12)
    expect(screen.getByTestId('pickerl-suggestion-reason')).toHaveTextContent('Fahrzeug ab 5 Jahren: jährlich')
  })

  it('keeps the plaque month inside the grace period', async () => {
    vehicleDetail = {
      pickerl_due: {
        next_suggestion: suggestion({
          year: 2027,
          month: 8,
          reason: 'TOLERANCE_MONTH_KEPT',
          annual_from_age_years: null,
        }),
      },
    }
    renderDialog()

    await waitFor(() => expect(screen.getByLabelText('Monat (1–12)')).toHaveValue(8))
    expect(screen.getByTestId('pickerl-suggestion-reason')).toHaveTextContent(
      'Innerhalb der Nachfrist: Monat bleibt 08',
    )
  })

  it('shows the interval reason in years', async () => {
    vehicleDetail = {
      pickerl_due: {
        next_suggestion: suggestion({ reason: 'INTERVAL_FROM_INSPECTION', interval_years: 2, annual_from_age_years: null }),
      },
    }
    renderDialog()

    expect(await screen.findByText('Nächste Begutachtung nach 2 Jahren')).toBeInTheDocument()
  })

  it('does not overwrite a manual entry and still allows a deviating value', async () => {
    vehicleDetail = { pickerl_due: { next_suggestion: suggestion() } }
    renderDialog()

    await waitFor(() => expect(screen.getByLabelText('Monat (1–12)')).toHaveValue(12))
    const month = screen.getByLabelText('Monat (1–12)')
    fireEvent.change(month, { target: { value: '3' } })

    expect(month).toHaveValue(3)
  })

  it('hides the reason and skips the suggestion when it was computed for another inspection date', async () => {
    vehicleDetail = { pickerl_due: { next_suggestion: suggestion({ inspected_on: '2026-12-05' }) } }
    renderDialog()

    await waitFor(() => expect(screen.getByLabelText('Begutachtet am')).toHaveValue('2026-12-06'))
    expect(screen.queryByTestId('pickerl-suggestion-reason')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Plakette Fälligkeit Jahr')).toHaveValue(2028)
  })

  it('shows no reason when the vehicle has no suggestion', () => {
    renderDialog()

    expect(screen.queryByTestId('pickerl-suggestion-reason')).not.toBeInTheDocument()
  })
})
