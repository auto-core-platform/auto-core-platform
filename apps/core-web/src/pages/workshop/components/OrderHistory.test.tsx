import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OrderHistory } from './OrderHistory'
import * as historyApi from '@/api/workshop-order-history'
import { formatDateTime } from '@/lib/format'
import { i18n } from '@/lib/i18n/init-i18n'
import { deWorkshop } from '@/test/de-workshop'
import enWorkshop from '../../../../../../locales/en/workshop.json' with { type: 'json' }

vi.mock('@/api/workshop-order-history')

const copy = deWorkshop.orderHistory
const oldPickup = '2026-03-01T15:00:00.000Z'
const newPickup = '2026-03-02T16:00:00.000Z'

const entry = (over: Partial<historyApi.WorkshopOrderHistoryEntry>): historyApi.WorkshopOrderHistoryEntry => ({
  id: 'a',
  occurredAt: '2026-03-01T11:26:00.000Z',
  kind: 'CHANGED',
  actorName: 'Lukas Hofer',
  bySystem: false,
  changes: [],
  ...over,
})

function mockHistory(result: Partial<ReturnType<typeof historyApi.useWorkshopOrderHistory>>) {
  const refetch = vi.fn()
  vi.mocked(historyApi.useWorkshopOrderHistory).mockReturnValue({
    isPending: false,
    isError: false,
    data: [],
    refetch,
    ...result,
  } as unknown as ReturnType<typeof historyApi.useWorkshopOrderHistory>)
  return refetch
}

const open = (title: string = copy.title) => {
  render(<OrderHistory orderId="o1" version="v1" />)
  fireEvent.click(screen.getByRole('button', { name: title }))
}

describe('OrderHistory (AUT-4037)', () => {
  afterEach(async () => {
    cleanup()
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    await act(async () => { await i18n.changeLanguage('de') })
  })

  it('is closed and reads nothing until it is on the screen or opened', () => {
    mockHistory({})
    render(<OrderHistory orderId="o1" version="v1" />)
    expect(screen.getByRole('button', { name: copy.title })).toHaveAttribute('aria-expanded', 'false')
    expect(historyApi.useWorkshopOrderHistory).toHaveBeenCalledWith('o1', 'v1', false)
  })

  it('reads its line once it comes on the screen, without being opened (AUT-4962)', () => {
    let show = (_visible: boolean) => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          show = (isIntersecting) => act(() => callback([{ isIntersecting } as IntersectionObserverEntry], this as never))
        }
        observe() {}
        disconnect() {}
      },
    )
    mockHistory({})
    render(<OrderHistory orderId="o1" version="v1" />)
    show(false)
    expect(historyApi.useWorkshopOrderHistory).not.toHaveBeenCalledWith('o1', 'v1', true)
    show(true)
    expect(historyApi.useWorkshopOrderHistory).toHaveBeenLastCalledWith('o1', 'v1', true)
    expect(screen.getByRole('button', { name: copy.title })).toHaveAttribute('aria-expanded', 'false')
  })

  it('names the number of entries and the newest one while it is closed', () => {
    mockHistory({ data: [entry({ changes: [{ field: 'mechanic', before: null, after: 'Eva Berger' }] }), entry({ id: 'b', kind: 'CREATED' })] })
    render(<OrderHistory orderId="o1" version="v1" />)
    const button = screen.getByRole('button', { name: copy.title })
    expect(button).toHaveTextContent('Eva Berger')
    expect(button).toHaveTextContent(formatDateTime('2026-03-01T11:26:00.000Z'))
    expect(button).toHaveAccessibleDescription(/^2/)
    fireEvent.click(button)
    expect(button).not.toHaveAccessibleDescription()
  })

  it('says who did what and when, with the old value of appointment and pickup time', () => {
    mockHistory({
      data: [
        entry({
          changes: [
            { field: 'pickupTime', before: oldPickup, after: newPickup },
            { field: 'appointmentStart', before: oldPickup, after: null },
            { field: 'status', before: 'SCHEDULED', after: 'CANCELLED' },
            { field: 'mechanic', before: null, after: 'Eva Berger' },
            { field: 'reportedIssue', before: 'Licht', after: 'Bremsen' },
            { field: 'handover', before: null, after: newPickup },
          ],
        }),
        entry({ id: 'b', kind: 'CREATED' }),
      ],
    })
    open()
    const section = screen.getByTestId('order-history')
    expect(section).toHaveTextContent(`${formatDateTime('2026-03-01T11:26:00.000Z')} · Lukas Hofer`)
    expect(section).toHaveTextContent(`Abholung auf ${formatDateTime(newPickup)} gesetzt (vorher ${formatDateTime(oldPickup)})`)
    expect(section).toHaveTextContent(`Termin entfernt (vorher ${formatDateTime(oldPickup)})`)
    expect(section).toHaveTextContent('Auftrag storniert')
    expect(section).toHaveTextContent('Mechaniker: Eva Berger')
    expect(section).toHaveTextContent('Problem: „Bremsen“ (vorher Licht)')
    expect(section).toHaveTextContent('Fahrzeug übergeben')
    expect(section).toHaveTextContent('Auftrag angelegt')
  })

  it('says the old and the new value of a moved appointment', () => {
    mockHistory({
      data: [
        entry({
          changes: [
            { field: 'appointmentStart', before: oldPickup, after: newPickup },
            { field: 'appointmentEnd', before: newPickup, after: oldPickup },
          ],
        }),
      ],
    })
    open()
    const section = screen.getByTestId('order-history')
    expect(section).toHaveTextContent(`Termin auf ${formatDateTime(newPickup)} gesetzt (vorher ${formatDateTime(oldPickup)})`)
    expect(section).toHaveTextContent(`Terminende auf ${formatDateTime(oldPickup)} gesetzt (vorher ${formatDateTime(newPickup)})`)
  })

  it('says unknown, not removed, for a mechanic whose record is gone', () => {
    mockHistory({
      data: [
        entry({ changes: [{ field: 'mechanic', before: null, after: '' }] }),
        entry({ id: 'b', changes: [{ field: 'mechanic', before: '', after: 'Eva Berger' }] }),
      ],
    })
    open()
    const section = screen.getByTestId('order-history')
    expect(section).toHaveTextContent(`Mechaniker: ${copy.unknown}`)
    expect(section).toHaveTextContent(`Mechaniker: Eva Berger (vorher ${copy.unknown})`)
    expect(section).not.toHaveTextContent('entfernt')
  })

  it('names the system or an unknown person when there is no name', () => {
    mockHistory({ data: [entry({ actorName: null, bySystem: true }), entry({ id: 'b', actorName: null })] })
    open()
    expect(screen.getByTestId('order-history')).toHaveTextContent(`· ${copy.system}`)
    expect(screen.getByTestId('order-history')).toHaveTextContent(`· ${copy.unknown}`)
  })

  it('reads in English', async () => {
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
    await act(async () => { await i18n.changeLanguage('en') })
    mockHistory({ data: [entry({ changes: [{ field: 'status', before: 'SCHEDULED', after: 'IN_PROGRESS' }] })] })
    open(enWorkshop.orderHistory.title)
    expect(screen.getByTestId('order-history')).toHaveTextContent(/Status: .+ \(before: .+\)/)
    expect(screen.getByTestId('order-history')).not.toHaveTextContent(/orderHistory|IN_PROGRESS|SCHEDULED/)
  })

  it('says when there is nothing yet', () => {
    mockHistory({ data: [] })
    open()
    expect(screen.getByText(copy.empty)).toBeInTheDocument()
  })

  it('shows loading', () => {
    mockHistory({ isPending: true, data: undefined })
    open()
    expect(screen.getByRole('status')).toHaveTextContent(copy.loading)
  })

  it('offers to reload after a failed request', () => {
    const refetch = mockHistory({ isError: true, data: undefined })
    open()
    expect(screen.getByRole('alert')).toHaveTextContent(copy.loadFailed)
    fireEvent.click(screen.getByRole('button', { name: copy.retry }))
    expect(refetch).toHaveBeenCalled()
  })
})
