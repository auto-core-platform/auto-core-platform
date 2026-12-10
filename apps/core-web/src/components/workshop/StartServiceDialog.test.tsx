import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import type { ReactElement } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StartServiceDialog } from './StartServiceDialog'
import * as workshopApi from '@/api/workshop'
import { expectFieldErrorLinked, expectFieldValid } from '@/test/form-a11y'
import deErrors from '../../../../../locales/de/errors.json'
import { deWorkshop } from '@/test/de-workshop'
import deCommon from '../../../../../locales/de/common.json'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import * as initI18n from '@/lib/i18n/init-i18n'
import { stripLazyNamespacesForTest } from '@/test/lazy-namespace-test-helpers'

const ss = deWorkshop.startService
const oi = deWorkshop.orderIntake

function LocationProbe() {
  return <div data-testid="location">{useLocation().pathname}</div>
}

function render(ui: ReactElement) {
  return rtlRender(<MemoryRouter>{ui}<LocationProbe /></MemoryRouter>)
}

function mockLastOdometer(data: unknown) {
  ;(workshopApi.useLastKnownOdometer as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data })
}

function mockFailingCreate(error: unknown) {
  const mutate = vi.fn((_data: unknown, opts: { onError: (e: unknown) => void }) => opts.onError(error))
  ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
}

async function submitWithOdometer() {
  render(
    <StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" />,
  )
  fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '12000' } })
  fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
  fireEvent.click(screen.getByRole('button', { name: ss.submit }))
}

vi.mock('@/api/workshop')
const attachNoticeTasks = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
vi.mock('@/components/vehicles/VehicleNoticeBanner', () => ({ VehicleNoticeBanner: () => null }))
vi.mock('@/features/workshop/use-intake-notice-tasks', () => ({
  useIntakeNoticeTasks: () => ({
    selection: { candidateIds: new Set<string>(), isChecked: () => false, onToggle: () => undefined },
    attach: attachNoticeTasks,
    reset: () => undefined,
  }),
}))
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe('StartServiceDialog', () => {
  afterEach(() => {
    cleanup()
    void ensureNamespaceLoaded('workshop')
  })

  beforeEach(() => {
    vi.clearAllMocks()
    ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    })
    mockLastOdometer(undefined)
  })

  it('shows the last known reading and accepts a thousands separator (AUT-1960)', async () => {
    mockLastOdometer({ odometer: 82310, recordedAt: '2026-03-14T09:00:00.000Z', orderNumber: 'WO-3', source: 'ORDER' })
    const mutate = vi.fn()
    ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    render(<StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" />)
    expect(await screen.findByTestId('odometer-last-known')).toHaveTextContent('Zuletzt: 82.310 km am 14.03.2026 (WO-3)')
    const input = screen.getByLabelText(ss.odometer)
    expect(input).toHaveAttribute('inputmode', 'numeric')
    fireEvent.change(input, { target: { value: '87.450' } })
    fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))
    await vi.waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
    expect(mutate.mock.calls[0][0]).toMatchObject({ odometer: 87450, vehicleId: 'v1' })
  })

  it('warns on a lower reading and only submits after confirmation (AUT-1960)', async () => {
    mockLastOdometer({ odometer: 82310, recordedAt: '2026-03-14T09:00:00.000Z', orderNumber: 'WO-3', source: 'ORDER' })
    const mutate = vi.fn()
    ;(workshopApi.useCreateWorkshopOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    render(<StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" />)
    fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '8745' } })
    fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
    expect(await screen.findByText(ss.odometerLower)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: ss.confirmSubmit }))
    await screen.findByText(new RegExp(ss.odometerConfirmed))
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))
    await vi.waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
    expect(mutate.mock.calls[0][0]).toMatchObject({ odometer: 8745 })
  })

  it('shows no last-known line and no warning without history, and rejects unparsable text (AUT-1960)', async () => {
    render(<StartServiceDialog open onOpenChange={vi.fn()} customerId="c1" vehicleId="v1" vehicleDescription="VW Golf" />)
    fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '12abc' } })
    fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))
    expect(await screen.findByText(ss.odometerInvalid)).toBeInTheDocument()
    expect(screen.queryByTestId('odometer-last-known')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('links the required odometer error to its input', async () => {
    render(
      <StartServiceDialog
        open
        onOpenChange={vi.fn()}
        customerId="customer-1"
        vehicleId="vehicle-1"
        vehicleDescription="VW Golf"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: ss.submit }))

    await screen.findAllByText(ss.required)
    expectFieldErrorLinked(screen.getByLabelText(ss.odometer), ss.required)
    // AUT-1815: fuel is not prefilled with 50 %, so an untouched field is a required error, not a saved value.
    expect(screen.getByLabelText(ss.fuelLevel)).toHaveValue(null)
    expectFieldErrorLinked(screen.getByLabelText(ss.fuelLevel), ss.required)
  })

  it('links the fuel level range error to its input', async () => {
    render(
      <StartServiceDialog
        open
        onOpenChange={vi.fn()}
        customerId="customer-1"
        vehicleId="vehicle-1"
        vehicleDescription="VW Golf"
      />,
    )

    fireEvent.change(await screen.findByLabelText(ss.odometer), { target: { value: '12000' } })
    fireEvent.change(screen.getByLabelText(ss.fuelLevel), { target: { value: '150' } })
    fireEvent.click(screen.getByRole('button', { name: ss.submit }))

    await screen.findByText(ss.fuelRange)
    expectFieldErrorLinked(screen.getByLabelText(ss.fuelLevel), ss.fuelRange)
    expectFieldValid(screen.getByLabelText(ss.odometer))
  })

  it('shows German start service copy when open after the workshop bundle loads', async () => {
    stripLazyNamespacesForTest()
    render(
      <StartServiceDialog
        open
        onOpenChange={vi.fn()}
        customerId="customer-1"
        vehicleId="vehicle-1"
        vehicleDescription="VW Golf"
      />,
    )

    expect(document.body.textContent).not.toMatch(/startService\./)
    expect(await screen.findByRole('heading', { name: ss.title })).toBeInTheDocument()
  })

  it('names the dialog and uses a tall retry when the workshop bundle fails', async () => {
    stripLazyNamespacesForTest()
    const ensureActual = initI18n.ensureNamespaceLoaded.bind(initI18n)
    for (const language of ['de', 'en'] as const) {
      i18n.removeResourceBundle(language, 'workshop')
    }
    const rejectSpy = vi.spyOn(initI18n, 'ensureNamespaceLoaded').mockImplementation((namespace) =>
      namespace === 'workshop' ? Promise.reject(new Error('chunk failed')) : ensureActual(namespace),
    )

    try {
      render(
        <StartServiceDialog
          open
          onOpenChange={vi.fn()}
          customerId="customer-1"
          vehicleId="vehicle-1"
          vehicleDescription="VW Golf"
        />,
      )

      expect(document.body.textContent).not.toMatch(/startService\./)
      expect(await screen.findByRole('heading', { name: deCommon.localeBundle.loadFailed })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: deCommon.localeBundle.retry })).toHaveClass('min-h-11')
    } finally {
      rejectSpy.mockRestore()
    }
  })

  it('renders no bundle gate copy while the dialog stays closed', () => {
    stripLazyNamespacesForTest()
    render(
      <StartServiceDialog
        open={false}
        onOpenChange={vi.fn()}
        customerId="customer-1"
        vehicleId="vehicle-1"
        vehicleDescription="VW Golf"
      />,
    )

    expect(screen.queryByText(deCommon.shell.loading)).not.toBeInTheDocument()
    expect(screen.queryByText(deCommon.localeBundle.loadFailed)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('409 VEHICLE_HAS_ACTIVE_ORDER shows the order number and an open link', async () => {
    mockFailingCreate({ status: 409, data: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'o-9', orderNumber: 'WO-2026-0009' } })
    await submitWithOdometer()

    const link = await screen.findByRole('button', { name: oi.openOrderNumber.replace('{{orderNumber}}', 'WO-2026-0009') })
    expect(screen.getByText(oi.activeOrderConflict.replace('{{orderNumber}}', 'WO-2026-0009'))).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
    fireEvent.click(link)
    expect(screen.getByTestId('location')).toHaveTextContent('/workshop/orders/o-9')
  })

  it('other errors toast the translated error message', async () => {
    mockFailingCreate({ status: 500, message: 'Boom' })
    await submitWithOdometer()

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith(deErrors.codes.HTTP_500))
    expect(toast.error).not.toHaveBeenCalledWith(ss.error)
    expect(screen.queryByRole('button', { name: /WO-/ })).not.toBeInTheDocument()
  })
})
