import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { OrderIntakeValueField } from './OrderIntakeValueField'
import { OrderIntakeHistory } from './OrderIntakeHistory'
import * as workshopApi from '@/api/workshop'
import * as historyApi from '@/api/workshop-intake-changes'
import { createHttpError } from '@/lib/error-utils'
import { deWorkshop } from '@/test/de-workshop'
import type { WorkshopOrder } from '@/api/types'
import type { IntakeValueField } from '@/features/workshop/intake-values'

vi.mock('@/api/workshop')
vi.mock('@/api/workshop-intake-changes')
const role = vi.hoisted(() => ({ current: 'SALES' }))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(role.current as 'SALES') }
})
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const copy = deWorkshop.orderHeader.intakeValues
const base = { id: 'o1', vehicle_id: 'v1' } as unknown as WorkshopOrder

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>

function mockApi(mutateAsync = vi.fn().mockResolvedValue({}), lastOdometer: number | null = null) {
  asMock(workshopApi.useUpdateWorkshopOrder).mockReturnValue({ mutateAsync, isPending: false })
  asMock(workshopApi.useLastKnownOdometer).mockReturnValue({ data: { odometer: lastOdometer, recordedAt: null } })
  return mutateAsync
}

async function edit(field: IntakeValueField, order: WorkshopOrder, text: string) {
  render(<OrderIntakeValueField order={order} field={field} canEdit />)
  fireEvent.click(screen.getByTestId(`order-intake-edit-${field}`))
  const input = (await screen.findByTestId('order-intake-editor')).querySelector('input')!
  fireEvent.change(input, { target: { value: text } })
}

const save = () => fireEvent.click(screen.getByRole('button', { name: copy.save }))

describe('OrderIntakeValueField (AUT-3909)', () => {
  afterEach(() => {
    cleanup()
    role.current = 'SALES'
    vi.clearAllMocks()
  })

  it.each([
    ['callbackPhone', '+43 660 1', '+43 660 1'],
    ['approvalLimitCents', '250,50', 25050],
    ['odometer', '51.200', 51200],
    ['fuelLevel', '75', 75],
    ['keyTag', ' Haken 12 ', 'Haken 12'],
  ] as const)('adds an unset %s', async (field, text, sent) => {
    const mutateAsync = mockApi()
    await edit(field, base, text)
    expect(screen.getByTestId(`order-intake-edit-${field}`)).toHaveAccessibleName(new RegExp(`: ${copy.add}$`))
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'o1', [field]: sent }))
  })

  it('changes and removes a set approval limit', async () => {
    const mutateAsync = mockApi()
    await edit('approvalLimitCents', { ...base, approval_limit_cents: 20000 }, '300')
    expect(screen.getByTestId('order-intake-edit-approvalLimitCents')).toHaveAccessibleName(new RegExp(`: ${copy.edit}$`))
    fireEvent.click(screen.getByRole('button', { name: copy.clear }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'o1', approvalLimitCents: null }))
  })

  it('says "offen" for a key tag nobody entered (AUT-4041)', () => {
    mockApi()
    render(<OrderIntakeValueField order={base} field="keyTag" canEdit />)
    expect(screen.getByTestId('order-intake-value-keyTag')).toHaveTextContent(deWorkshop.orderPage.facts.none)
  })

  it('removes a set key tag (AUT-4041)', async () => {
    const mutateAsync = mockApi()
    await edit('keyTag', { ...base, key_tag: '12' }, '12')
    fireEvent.click(screen.getByRole('button', { name: copy.clear }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'o1', keyTag: null }))
  })

  it('fills the callback number from the numbers of the customer and saves it as plain text (AUT-4905)', async () => {
    const mutateAsync = mockApi()
    const customer = { phone: '0664 1000001', further_phones: [{ phone: '0316 555123', kind: 'WORK', note: null }] }
    await edit('callbackPhone', { ...base, customer } as unknown as WorkshopOrder, 'x')
    fireEvent.click(screen.getByRole('button', { name: /0316 555123.*Arbeit/ }))

    expect(screen.getByRole('textbox')).toHaveValue('0316 555123')
    expect(mutateAsync).not.toHaveBeenCalled()
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'o1', callbackPhone: '0316 555123' }))
  })

  it('offers no pick buttons with one number (AUT-4905)', async () => {
    mockApi()
    await edit('callbackPhone', { ...base, customer: { phone: '0664 1000001', further_phones: [] } } as unknown as WorkshopOrder, 'x')
    expect(screen.queryByRole('group', { name: deWorkshop.startService.callbackPhonePick })).not.toBeInTheDocument()
  })

  it('shows an error for an invalid value and sends nothing', async () => {
    const mutateAsync = mockApi()
    await edit('fuelLevel', base, '120')
    save()
    expect(await screen.findByText(copy.invalid)).toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('asks before saving an odometer below the last reading', async () => {
    const mutateAsync = mockApi(undefined, 60000)
    await edit('odometer', { ...base, odometer: 50000 }, '55000')
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent('60.000')
    expect(mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: copy.saveAnyway }))
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'o1', odometer: 55000, confirmLowerOdometer: true }),
    )
  })

  it('asks when only the server knows the higher reading', async () => {
    const refusal = createHttpError('lower', 409, { code: 'WORKSHOP_ORDER_ODOMETER_LOWER' })
    mockApi(vi.fn().mockRejectedValue(refusal))
    await edit('odometer', base, '100')
    save()
    expect(await screen.findByRole('button', { name: copy.saveAnyway })).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('shows a toast when saving fails', async () => {
    mockApi(vi.fn().mockRejectedValue(new Error('boom')))
    await edit('callbackPhone', base, '+43 1')
    save()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String)))
  })

  it.each([
    ['a locked order', 'SALES', false],
    ['a role without the update permission', 'ACCOUNTING', true],
  ])('offers no editor for %s', (_case, asRole, canEdit) => {
    role.current = asRole
    mockApi()
    render(<OrderIntakeValueField order={base} field="callbackPhone" canEdit={canEdit} />)
    expect(screen.getByTestId('order-intake-value-callbackPhone')).toHaveTextContent(deWorkshop.orderHeader.notSet)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('OrderIntakeHistory (AUT-3909)', () => {
  afterEach(cleanup)

  function open(query: Record<string, unknown>) {
    asMock(historyApi.useWorkshopOrderIntakeChanges).mockReturnValue(query)
    render(<OrderIntakeHistory orderId="o1" />)
    fireEvent.click(screen.getByRole('button', { name: copy.history.title }))
  }

  it('lists person, old and new value', () => {
    open({
      data: [
        {
          id: 'a1',
          occurredAt: new Date().toISOString(),
          actorName: 'Advisor',
          changes: [{ field: 'approvalLimitCents', before: null, after: '35000' }],
        },
      ],
    })
    const history = screen.getByTestId('order-intake-history')
    expect(history).toHaveTextContent('Advisor')
    expect(history).toHaveTextContent(`${deWorkshop.orderHeader.notSet} → `)
    expect(history).toHaveTextContent('350,00')
  })

  it('shows the empty state', () => {
    open({ data: [] })
    expect(screen.getByText(copy.history.empty)).toBeInTheDocument()
  })

  it('offers a reload after a failed load', () => {
    const refetch = vi.fn()
    open({ isError: true, refetch })
    fireEvent.click(screen.getByRole('button', { name: copy.history.retry }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })
  it('AUT-3912: WHEN km were not readable THEN the order says they are missing and offers "Nachtragen"', async () => {
    const mutateAsync = mockApi()
    await edit('odometer', { ...base, odometer_unreadable: true, odometer: null }, '91.000')
    expect(screen.getByTestId('order-intake-value-odometer')).toHaveTextContent(copy.missingOdometer)
    expect(screen.getByTestId('order-intake-edit-odometer')).toHaveAccessibleName(new RegExp(`: ${copy.addLater}$`))
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'o1', odometer: 91000 }))
  })

  it('AUT-3912: WHEN fuel was not readable THEN the order says it is missing', () => {
    mockApi()
    render(<OrderIntakeValueField order={{ ...base, fuel_level_unreadable: true, fuel_level: null }} field="fuelLevel" canEdit />)
    expect(screen.getByTestId('order-intake-value-fuelLevel')).toHaveTextContent(copy.missingFuel)
  })

  it('AUT-3912: WHEN 0 km is typed THEN it needs a confirmation', async () => {
    const mutateAsync = mockApi()
    await edit('odometer', base, '0')
    save()
    expect(await screen.findByRole('alert')).toHaveTextContent(deWorkshop.orderIntake.odometerZero)
    expect(mutateAsync).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: copy.saveAnyway }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'o1', odometer: 0, confirmLowerOdometer: true }))
  })
})
