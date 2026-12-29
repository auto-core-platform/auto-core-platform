import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { accessForRole } from '@/access/test-access'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { describeMeasurementError } from '@/api/measurement-errors'
import { WorkshopOrderMeasurementsSection } from './WorkshopOrderMeasurementsSection'

const bench = vi.hoisted(() => ({ present: true }))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole('ADMIN'),
}))

vi.mock('@/api/workshop-measurements', () => ({
  useWorkshopMeasurements: (orderId: string, page = 1) =>
    orderId === 'order-empty'
      ? { data: { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } } }
      : {
          data: {
            data: [
        {
          id: 'import-1',
          state: 'APPLIED',
          native_measurement_reference: 'SYNTH-NATIVE-RESULT-1',
          quarantine_reason: null,
          applied_measurement: {
            device_serial: 'SYNTH-BRAKE-SERIAL-1',
            wheels: [
              { axle: 1, side: 'LEFT', force: '2.100', unit: 'kN' },
              { axle: 1, side: 'RIGHT', force: '2.000', unit: 'kN' },
              { axle: 2, side: 'LEFT', force: '1.200', unit: 'kN' },
              { axle: 2, side: 'RIGHT', force: '1.100', unit: 'kN' },
            ],
          },
        },
      ],
            meta: { total: 51, page, pageSize: 50, pageCount: 2 },
          },
        },
  useInspectionDeviceSources: () => ({
    data: {
      data: bench.present
        ? [{ id: 'device-1', device_serial: 'SYNTH-BRAKE-SERIAL-1', device_model: 'SYNTH-BRAKE-MODEL' }]
        : [],
    },
  }),
  usePreviewWorkshopMeasurement: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
    isError: false,
    reset: vi.fn(),
  }),
  useApplyWorkshopMeasurement: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
    isError: false,
    reset: vi.fn(),
  }),
}))

describe('WorkshopOrderMeasurementsSection', () => {
  afterEach(() => {
    bench.present = true
  })

  it.each([
    ['order-empty', 0],
    ['order-1', 1],
  ])('without a test bench the row of %s shows only when there are results', (orderId, rows) => {
    bench.present = false
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <WorkshopOrderMeasurementsSection orderId={orderId} />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    expect(screen.queryAllByTestId('order-brakes-row')).toHaveLength(rows)
    expect(screen.queryByRole('button', { name: 'Messung importieren' })).not.toBeInTheDocument()
  })

  it('renders applied measurement history with German labels and paging', () => {
    const client = new QueryClient()
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <WorkshopOrderMeasurementsSection orderId='order-1' />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('order-brakes-row')).toHaveTextContent('Bremsen')
    expect(
      screen.queryByText('Externe Bremsmessung prüfen und als Nachweis übernehmen.'),
    ).not.toBeInTheDocument()
    expect(screen.getByText('SYNTH-NATIVE-RESULT-1')).toBeInTheDocument()
    expect(screen.getByText('Übernommen')).toBeInTheDocument()
    expect(screen.getByText(/Achse 1 links/)).toBeInTheDocument()
    expect(screen.getByText('Gerät: SYNTH-BRAKE-SERIAL-1')).toBeInTheDocument()
    expect(screen.getByText('Seite 1 / 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Messung importieren' })).toHaveAttribute(
      'data-action-id',
      'workOrder.importMeasurement',
    )
  })

  it('opens the import dialog when ?action=workOrder.importMeasurement is in the URL', () => {
    const client = new QueryClient()
    render(
      <MemoryRouter initialEntries={['/workshop/orders/order-1?action=workOrder.importMeasurement']}>
        <QueryClientProvider client={client}>
          <WorkshopOrderMeasurementsSection orderId='order-1' />
        </QueryClientProvider>
      </MemoryRouter>,
    )
    expect(screen.getByText('Bremsmessung importieren')).toBeInTheDocument()
  })

  it('maps measurement error codes to German copy', () => {
    expect(describeMeasurementError(new Error('DEVICE_BINDING_MISMATCH'))).toBe(
      'Gerätebindung stimmt nicht.',
    )
  })

  // Regression guard (AUT-1112): empty brake measurements section has no sentence.
  it('omits "Noch keine Bremsmessungen für diesen Auftrag." when no measurements exist', () => {
    const client = new QueryClient()
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <WorkshopOrderMeasurementsSection orderId='order-empty' />
        </QueryClientProvider>
      </MemoryRouter>,
    )

    expect(screen.getByTestId('order-brakes-row')).toHaveTextContent('Bremsen')
    expect(screen.queryByText('Noch keine Bremsmessungen für diesen Auftrag.')).not.toBeInTheDocument()
  })
})
