import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as inspectionApi from '@/api/vehicle-inspection-records'
import type { PickerlNextSuggestion } from './pickerl-suggestion'
import { RecordPickerlDialog } from './RecordPickerlDialog'

vi.mock('@/api/vehicle-inspection-records')

const updateTask = vi.hoisted(() => vi.fn())
const askWaiver = vi.hoisted(() => vi.fn(() => true))
vi.mock('@/features/workshop/repair-order/ask-repair-order-waiver', () => ({ askForRepairOrderWaiver: askWaiver }))
vi.mock('@/api/workshop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workshop')>()),
  useUpdateWorkshopTask: () => ({ mutateAsync: updateTask }),
}))
let openOrder: unknown = null

let vehicleDetail: unknown
vi.mock('@/api/vehicles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/vehicles')>()
  return {
    ...actual,
    useOpenPickerlWorkshopOrder: () => ({ data: openOrder }),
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
      <MemoryRouter>
        <RecordPickerlDialog
          vehicleId='vehicle-1'
          open
          initialInspectedOn={initialInspectedOn}
          onOpenChange={vi.fn()}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('RecordPickerlDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vehicleDetail = { pickerl_due: { next_suggestion: null } }
    openOrder = null
    updateTask.mockReset()
    vi.mocked(inspectionApi.useCreateVehicleInspectionRecord).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    } as never)
  })

  it('prefills the inspection date supplied after task completion', () => {
    renderDialog('2020-01-02')

    expect(screen.getByLabelText('Begutachtet am')).toHaveValue('02.01.2020')
  })

  it('prefills year + 1 and the reason for an old vehicle', async () => {
    vehicleDetail = { pickerl_due: { next_suggestion: suggestion() } }
    renderDialog()

    await waitFor(() => expect(screen.getByLabelText('Plakette Fälligkeit Jahr')).toHaveTextContent('2027'))
    expect(screen.getByLabelText('Monat')).toHaveTextContent('Dezember')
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

    await waitFor(() => expect(screen.getByLabelText('Monat')).toHaveTextContent('August'))
    expect(screen.getByTestId('pickerl-suggestion-reason')).toHaveTextContent(
      'Innerhalb der Toleranz: Monat bleibt 08',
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

  it('AUT-4238: WHEN the new plaque is capped at the tenth year THEN 09/2029 and the reason are shown', async () => {
    vehicleDetail = {
      pickerl_due: {
        next_suggestion: suggestion({
          inspected_on: '2028-09-15',
          year: 2029,
          month: 9,
          reason: 'CAPPED_AT_TENTH_YEAR',
          interval_years: 2,
          annual_from_age_years: 10,
        }),
      },
    }
    renderDialog('2028-09-15')

    expect(await screen.findByTestId('pickerl-suggestion-reason')).toHaveTextContent('Höchstens 10 Jahre, danach jährlich')
    expect(screen.getByLabelText('Plakette Fälligkeit Jahr')).toHaveTextContent('2029')
    expect(screen.getByLabelText('Monat')).toHaveTextContent('September')
  })

  it('does not overwrite a manual entry and still allows a deviating value', async () => {
    vehicleDetail = { pickerl_due: { next_suggestion: suggestion() } }
    renderDialog()

    await waitFor(() => expect(screen.getByLabelText('Monat')).toHaveTextContent('Dezember'))
    const month = screen.getByLabelText('Monat')
    fireEvent.keyDown(month, { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name: 'März' }))

    expect(month).toHaveTextContent('März')
  })

  it('hides the reason and skips the suggestion when it was computed for another inspection date', async () => {
    vehicleDetail = { pickerl_due: { next_suggestion: suggestion({ inspected_on: '2026-12-05' }) } }
    renderDialog()

    await waitFor(() => expect(screen.getByLabelText('Begutachtet am')).toHaveValue('06.12.2026'))
    expect(screen.queryByTestId('pickerl-suggestion-reason')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Plakette Fälligkeit Jahr')).toHaveTextContent('2028')
  })

  it('shows no reason when the vehicle has no suggestion', () => {
    renderDialog()

    expect(screen.queryByTestId('pickerl-suggestion-reason')).not.toBeInTheDocument()
  })

  it('leaves year and month empty and shows the first-registration hint when it is missing', async () => {
    vehicleDetail = { first_registration_date: null, pickerl_due: { next_suggestion: null } }
    renderDialog()

    expect(await screen.findByTestId('pickerl-first-registration-missing')).toHaveTextContent('Erstzulassung fehlt')
    expect(screen.getByRole('link', { name: 'Erstzulassung nachtragen' })).toHaveAttribute('href', '/vehicles/vehicle-1')
    expect(screen.getByLabelText('Plakette Fälligkeit Jahr')).toHaveTextContent('Jahr wählen')
    expect(screen.getByLabelText('Monat')).toHaveTextContent('Monat wählen')
    expect(screen.queryByTestId('pickerl-suggestion-reason')).not.toBeInTheDocument()
  })

  it('keeps the legacy default without hint when the vehicle has a first registration', async () => {
    vehicleDetail = { first_registration_date: '2018-05-04', pickerl_due: { next_suggestion: null } }
    renderDialog()

    await waitFor(() => expect(screen.getByLabelText('Plakette Fälligkeit Jahr')).toHaveTextContent('2028'))
    expect(screen.queryByTestId('pickerl-first-registration-missing')).not.toBeInTheDocument()
  })

  describe('field validation', () => {
    it('offers years from the inspection year to +4', async () => {
      renderDialog('2026-12-06')

      fireEvent.keyDown(screen.getByLabelText('Plakette Fälligkeit Jahr'), { key: 'Enter' })
      const years = (await screen.findAllByRole('option')).map((option) => option.textContent)
      expect(years).toEqual(['2026', '2027', '2028', '2029', '2030'])
    })
  })

  describe('open §57a order', () => {
    const order = {
      id: 'order-1',
      order_number: 'WO-2026-0010',
      pickerl_task_id: 'task-1',
      pickerl_task_status: 'NOT_STARTED',
    }

    function mockCreate() {
      const mutateAsync = vi.fn().mockResolvedValue({})
      vi.mocked(inspectionApi.useCreateVehicleInspectionRecord).mockReturnValue({
        mutateAsync,
        isPending: false,
      } as never)
      return mutateAsync
    }

    it('links the open order, preselects marking the task done and stores the task on the record', async () => {
      openOrder = order
      const create = mockCreate()
      renderDialog()

      expect(screen.getByRole('link', { name: 'WO-2026-0010' })).toHaveAttribute('href', '/workshop/orders/order-1')
      const checkbox = screen.getByRole('checkbox', { name: /Aufgabe im Auftrag WO-2026-0010 als erledigt markieren/ })
      expect(checkbox).toBeChecked()

      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

      await waitFor(() => expect(updateTask).toHaveBeenCalledWith({ orderId: 'order-1', taskId: 'task-1', status: 'DONE' }))
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ workshop_task_id: 'task-1' }))
    })

    it('asks for the reason when the missing repair order refuses the task (AUT-4909)', async () => {
      openOrder = order
      mockCreate()
      const refused = new Error('refused')
      updateTask.mockRejectedValueOnce(refused)
      renderDialog()

      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

      await waitFor(() => expect(askWaiver).toHaveBeenCalledWith(refused, 'order-1', expect.any(Function)))
    })

    it('keeps the task open when the checkbox is cleared but still links it', async () => {
      openOrder = order
      const create = mockCreate()
      renderDialog()

      fireEvent.click(screen.getByRole('checkbox'))
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

      await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ workshop_task_id: 'task-1' })))
      expect(updateTask).not.toHaveBeenCalled()
    })

    it('offers no checkbox when the task is already done', () => {
      openOrder = { ...order, pickerl_task_status: 'DONE' }
      renderDialog()

      expect(screen.getByRole('link', { name: 'WO-2026-0010' })).toBeInTheDocument()
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    })

    it('offers no link, checkbox or task update for an order at another site', async () => {
      openOrder = { ...order, is_active_site: false, site_name: 'Wien' }
      const create = mockCreate()
      renderDialog()

      expect(screen.queryByTestId('pickerl-open-order')).not.toBeInTheDocument()
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
      expect(create.mock.calls[0][0].workshop_task_id).toBeUndefined()
      expect(updateTask).not.toHaveBeenCalled()
    })

    it('offers no other order when the dialog was opened for a specific task', async () => {
      openOrder = order
      const create = mockCreate()
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>
            <RecordPickerlDialog vehicleId='vehicle-1' open workshopTaskId='other-task' onOpenChange={vi.fn()} />
          </MemoryRouter>
        </QueryClientProvider>,
      )

      expect(screen.queryByTestId('pickerl-open-order')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ workshop_task_id: 'other-task' })))
      expect(updateTask).not.toHaveBeenCalled()
    })

    it('shows no order block and sends no task id without an open order', async () => {
      const create = mockCreate()
      renderDialog()

      expect(screen.queryByTestId('pickerl-open-order')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1))
      expect(create.mock.calls[0][0].workshop_task_id).toBeUndefined()
      expect(updateTask).not.toHaveBeenCalled()
    })
  })
})
