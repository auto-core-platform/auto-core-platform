import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import * as workshopApi from '@/api/workshop'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import errorsDe from '../../../../../locales/de/errors.json' with { type: 'json' }
import { BoardReassignControl } from './BoardReassignControl'

const accessMock = vi.hoisted(() => ({ current: null as unknown as Access }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessMock.current }))
vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const order = (orderId: string, suggestedMechanicId: string | null, runningTime = false) => ({
  orderId,
  orderNumber: `WO-${orderId}`,
  plate: 'W-1',
  scheduledStartAt: null,
  hours: 2,
  runningTime,
  suggestedMechanicId,
})

const preview: workshopApi.ReassignBoardPreview = {
  mechanicName: 'Max',
  leaveUntil: '2031-03-04',
  orders: [order('1', 'anna'), order('2', 'anna', true), order('3', null)],
  candidates: [
    { id: 'anna', name: 'Anna', present: true, freeHours: 5.5 },
    { id: 'bert', name: 'Bert', present: false, freeHours: null },
  ],
}

const mutateAsync = vi.fn()
const refetch = vi.fn()

function givenPreview(state: { data?: workshopApi.ReassignBoardPreview; isError?: boolean }) {
  vi.mocked(workshopApi.useBoardReassignPreview).mockReturnValue({ isError: false, refetch, ...state } as never)
}

function givenMutation() {
  vi.mocked(workshopApi.useReassignBoard).mockReturnValue({ mutateAsync, isPending: false } as never)
}

/** The error the client gets for this response body. */
const serverError = (body: Record<string, string>, status: number) =>
  parseHttpError(new Response(JSON.stringify(body), { status }))

async function submitAll() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '2 umverteilen' }))
  })
}

const openDialog = () => fireEvent.click(screen.getByRole('button', { name: '3 Aufträge umverteilen' }))
const target = (orderNumber: string) => screen.getByLabelText(`Mechaniker für ${orderNumber}`) as HTMLSelectElement

beforeAll(async () => {
  await i18n.changeLanguage('de')
})

beforeEach(() => {
  vi.clearAllMocks()
  accessMock.current = accessForRole('OWNER')
  mutateAsync.mockResolvedValue({ moved: 2 })
  givenPreview({ data: preview })
  givenMutation()
})

afterEach(cleanup)

describe('BoardReassignControl (AUT-3753)', () => {
  it('shows the count in the column header and offers it in Cmd+K', () => {
    render(<BoardReassignControl mechanicId="max" />)
    const palette = renderHook(() => useMountedPageActions())

    expect(screen.getByRole('button', { name: '3 Aufträge umverteilen' })).toBeTruthy()
    expect(palette.result.current.map((action) => action.label)).toContain('3 Aufträge von Max umverteilen')
  })

  it('shows no button when no order falls into the absence', () => {
    givenPreview({ data: { ...preview, orders: [] } })
    render(<BoardReassignControl mechanicId="max" />)

    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers a retry when the proposal cannot be loaded', () => {
    givenPreview({ isError: true })
    render(<BoardReassignControl mechanicId="max" />)

    fireEvent.click(screen.getByRole('button', { name: 'Umverteilen nicht geladen · Erneut' }))

    expect(refetch).toHaveBeenCalledOnce()
  })

  it('offers nothing to a role without the assign permission', () => {
    accessMock.current = accessForRole('TECH')
    render(<BoardReassignControl mechanicId="max" />)

    expect(screen.queryByRole('button')).toBeNull()
  })

  it('prefills the proposal and lets single rows be changed before one confirmation', async () => {
    render(<BoardReassignControl mechanicId="max" />)
    openDialog()

    const dialog = screen.getByTestId('board-reassign-dialog')
    expect(within(dialog).getAllByTestId('board-reassign-row')).toHaveLength(3)
    expect(target('WO-1').value).toBe('anna')
    expect(target('WO-3').value).toBe('')
    expect(within(dialog).getAllByRole('option', { name: 'Anna · 5,5 h frei' })).toHaveLength(3)
    expect(within(dialog).getAllByRole('option', { name: 'Bert · nicht da' })).toHaveLength(3)
    expect(within(dialog).getByText('Laufende Zeit wird beendet')).toBeTruthy()
    fireEvent.change(target('WO-1'), { target: { value: 'bert' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '2 umverteilen' }))
    })

    expect(mutateAsync).toHaveBeenCalledWith([
      { orderId: '1', expectedMechanicId: 'max', mechanicId: 'bert' },
      { orderId: '2', expectedMechanicId: 'max', mechanicId: 'anna', endRunningTime: true },
    ])
    expect(screen.queryByTestId('board-reassign-dialog')).toBeNull()
  })

  it('undoes all moves with one "Rückgängig"', async () => {
    render(<BoardReassignControl mechanicId="max" />)
    openDialog()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '2 umverteilen' }))
    })
    const [message, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [
      string,
      { action: { label: string; onClick: () => void } },
    ]
    expect(message).toBe('2 Aufträge umverteilt')
    expect(options.action.label).toBe('Rückgängig')

    await act(async () => options.action.onClick())

    expect(mutateAsync).toHaveBeenLastCalledWith([
      { orderId: '1', expectedMechanicId: 'anna', mechanicId: 'max' },
      { orderId: '2', expectedMechanicId: 'anna', mechanicId: 'max' },
    ])
    expect(toast.success).toHaveBeenLastCalledWith('Umverteilung rückgängig')
  })

  it('names the failing row although the server sends no number for a vanished order', async () => {
    mutateAsync.mockRejectedValue(await serverError({ code: 'WORKSHOP_BOARD_ORDER_NOT_FOUND', orderId: '2' }, 404))
    const view = render(<BoardReassignControl mechanicId="max" />)
    openDialog()
    await submitAll()
    // The reloaded list no longer holds the order.
    givenPreview({ data: { ...preview, orders: [preview.orders[0]!, preview.orders[2]!] } })
    view.rerender(<BoardReassignControl mechanicId="max" />)

    const alert = screen.getByRole('alert').textContent ?? ''
    const reason = errorsDe.codes.WORKSHOP_BOARD_ORDER_NOT_FOUND.replace('{{orderNumber}}', 'WO-2')
    expect(alert).toBe(`${reason} Nichts gespeichert.`)
    expect(alert).not.toContain('{{')
  })

  it('marks the failing row and prefixes its number to a reason without one', async () => {
    const body = { code: 'WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED', orderId: '2', orderNumber: 'WO-2' }
    mutateAsync.mockRejectedValue(await serverError(body, 409))
    render(<BoardReassignControl mechanicId="max" />)
    openDialog()
    await submitAll()

    expect(screen.getByRole('alert').textContent).toContain(
      `WO-2: ${errorsDe.codes.WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED}`,
    )
    expect(screen.getAllByTestId('board-reassign-row')[1]!.className).toContain('border-destructive')
  })

  it('names a vanished order when the undo fails', async () => {
    render(<BoardReassignControl mechanicId="max" />)
    openDialog()
    await submitAll()
    const options = vi.mocked(toast.success).mock.calls[0]![1] as unknown as { action: { onClick: () => void } }
    mutateAsync.mockRejectedValue(await serverError({ code: 'WORKSHOP_BOARD_ORDER_NOT_FOUND', orderId: '1' }, 404))

    await act(async () => options.action.onClick())

    expect(toast.error).toHaveBeenCalledWith(
      errorsDe.codes.WORKSHOP_BOARD_ORDER_NOT_FOUND.replace('{{orderNumber}}', 'WO-1'),
    )
  })

  it('explains the disabled confirm button when no row has a mechanic', () => {
    givenPreview({ data: { ...preview, orders: [order('3', null)] } })
    render(<BoardReassignControl mechanicId="max" />)
    fireEvent.click(screen.getByRole('button', { name: '1 Auftrag umverteilen' }))

    expect(screen.getByRole('button', { name: '0 umverteilen' })).toHaveProperty('disabled', true)
    expect(screen.getByText('Keinen Mechaniker gewählt.')).toBeTruthy()
  })
})
