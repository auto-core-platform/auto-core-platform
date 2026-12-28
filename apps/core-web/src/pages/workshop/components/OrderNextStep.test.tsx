import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as checkInApi from '@/api/workshop-check-in'
import * as estimateApi from '@/api/workshop-estimates'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderNextStep } from './OrderNextStep'

registerGermanUiForTests()

const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/api/workshop-check-in')
vi.mock('@/api/workshop-estimates', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')
  return { ...actual, useWorkshopOrderEstimate: vi.fn() }
})

const findings = vi.hoisted(() => ({ data: [] as Array<{ status: string }>, isLoading: false }))
vi.mock('@/components/workshop/MechanicFindingAdvisorPanel', () => ({
  useOrderMechanicFindings: vi.fn((orderId: string | null) => (orderId ? findings : { data: undefined, isLoading: false })),
}))
const supplyState = vi.hoisted(() => ({ missingLineIds: null as ReadonlySet<string> | null }))
vi.mock('@/features/part-supply/part-supply-context', () => ({
  usePartSupplyState: () => ({ lines: new Map(), missingLineIds: supplyState.missingLineIds }),
}))

const checkInMock = vi.mocked(checkInApi.useWorkshopCheckIn)
const estimateMock = vi.mocked(estimateApi.useWorkshopOrderEstimate)
const CHECK_IN = '/workshop/orders/o1/check-in'

const setCheckIn = (value: { isSuccess: boolean; isError?: boolean; data?: { status: string } | null }) =>
  checkInMock.mockReturnValue({ isError: false, data: null, ...value } as unknown as ReturnType<typeof checkInApi.useWorkshopCheckIn>)
const setEstimate = (data: unknown, isLoading = false) =>
  estimateMock.mockReturnValue({ data, isLoading } as unknown as ReturnType<typeof estimateApi.useWorkshopOrderEstimate>)
const order = (status: string, tasks: unknown[] = []) => ({ id: 'o1', status, tasks }) as unknown as WorkshopOrder
const renderLine = (o: WorkshopOrder, href: string | null = null) =>
  render(
    <MemoryRouter>
      <OrderNextStep order={o} checkInHref={href} />
    </MemoryRouter>,
  )

beforeEach(() => {
  authRole.role = 'SALES'
  setCheckIn({ isSuccess: true, data: { status: 'COMPLETED' } })
  setEstimate(null)
  findings.data = []
  findings.isLoading = false
  supplyState.missingLineIds = null
})
afterEach(cleanup)

describe('OrderNextStep (AUT-2720)', () => {
  it('links the open check-in', () => {
    setCheckIn({ isSuccess: true, data: { status: 'DRAFT' } })
    renderLine(order('INTAKE'), CHECK_IN)
    expect(screen.getByTestId('order-next-step')).toHaveTextContent('Fahrzeugannahme abschließen')
    expect(screen.getByRole('link', { name: 'Zur Annahme' })).toHaveAttribute('href', CHECK_IN)
  })

  it('renders nothing while the check-in loads', () => {
    setCheckIn({ isSuccess: false })
    renderLine(order('INTAKE'), CHECK_IN)
    expect(screen.queryByTestId('order-next-step')).toBeNull()
  })

  it('shows the pending approval with the waiting time and a link to the version', () => {
    const sentAt = new Date(Date.now() - 2 * 3_600_000).toISOString()
    setEstimate({ versions: [{ version: 2, status: 'SENT', sent_at: sentAt, total_gross: '100.00' }], current_total_gross: null, overrun_warning: null })
    renderLine(order('IN_PROGRESS', [{ status: 'IN_PROGRESS' }]))
    expect(screen.getByTestId('order-next-step')).toHaveTextContent('Wartet auf Freigabe vom Kunden, seit 2 Std.')
    expect(screen.getByTestId('next-step-since')).toHaveAttribute('title', expect.any(String))
    expect(screen.getByRole('link', { name: 'KVA öffnen' })).toHaveAttribute('href', '/#estimate-version-2')
  })

  it('shows the extra costs', () => {
    setEstimate({ versions: [{ version: 1, status: 'APPROVED', total_gross: '216.00' }], current_total_gross: '336.00', overrun_warning: null })
    renderLine(order('IN_PROGRESS', [{ status: 'IN_PROGRESS' }]))
    expect(screen.getByTestId('order-next-step').textContent).toMatch(/Mehrkosten mit dem Kunden klären \(\+ €\s120,00\)/)
    expect(screen.getByRole('link', { name: 'KVA öffnen' })).toBeInTheDocument()
  })

  const withPart = () =>
    order('IN_PROGRESS', [{ status: 'IN_PROGRESS', lineItems: [{ id: 'l1', type: 'PART', partExecutionStatus: 'PENDING_PICK' }] }])

  it.each([
    ['missing', ['l1'], 'Wartet auf 1 Teil'],
    ['on the shelf', [], '1 Teil kommissionieren'],
    ['of unknown supply', null, '1 Teil offen'],
  ])('shows a part that is %s without an action', (_name, missing, text) => {
    supplyState.missingLineIds = missing && new Set(missing)
    renderLine(withPart())
    expect(screen.getByTestId('order-next-step')).toHaveTextContent(text)
    expect(screen.queryByTestId('next-step-action')).toBeNull()
  })

  it('shows the task that waits for the customer, with since when', () => {
    const since = new Date(Date.now() - 2 * 3_600_000).toISOString()
    renderLine(order('IN_PROGRESS', [{ status: 'WAITING_CUSTOMER', status_changed_at: since }]))
    expect(screen.getByTestId('order-next-step')).toHaveTextContent('Wartet auf Kunde, seit 2 Std.')
  })

  it('shows an unanswered finding, not the answered ones', () => {
    findings.data = [{ status: 'PENDING' }, { status: 'EXECUTED' }]
    renderLine(order('IN_PROGRESS', [{ status: 'IN_PROGRESS' }]))
    expect(screen.getByTestId('order-next-step')).toHaveTextContent('1 Befund offen')
  })

  it('renders nothing while the findings load', () => {
    findings.isLoading = true
    renderLine(order('IN_PROGRESS', [{ status: 'IN_PROGRESS' }]))
    expect(screen.queryByTestId('order-next-step')).toBeNull()
  })

  it('jumps to billing: scrolls to the footer and focuses its primary action', () => {
    document.body.insertAdjacentHTML('beforeend', '<section id="order-checkout"><button data-action-id="workOrder.checkout">Abrechnen</button></section>')
    const footer = document.getElementById('order-checkout') as HTMLElement
    footer.scrollIntoView = vi.fn()
    renderLine(order('IN_PROGRESS', [{ status: 'DONE' }]))
    expect(screen.getByTestId('order-next-step')).toHaveTextContent('Alle Aufgaben erledigt')
    fireEvent.click(screen.getByRole('link', { name: 'Zum Abrechnen' }))
    expect(footer.scrollIntoView).toHaveBeenCalledWith({ block: 'end' })
    expect(document.activeElement).toHaveAttribute('data-action-id', 'workOrder.checkout')
    footer.remove()
  })

  it('shows the done line without a billing jump for mechanics, who have no checkout', () => {
    authRole.role = 'TECH'
    renderLine(order('IN_PROGRESS', [{ status: 'DONE' }]))
    expect(screen.getByTestId('order-next-step')).toHaveTextContent('Alle Aufgaben erledigt')
    expect(screen.queryByRole('link', { name: 'Zum Abrechnen' })).toBeNull()
    expect(screen.queryByTestId('next-step-action')).toBeNull()
  })

  it('scrolls to the estimate version again when its link is clicked a second time', () => {
    const sentAt = new Date(Date.now() - 2 * 3_600_000).toISOString()
    setEstimate({ versions: [{ version: 2, status: 'SENT', sent_at: sentAt, total_gross: '100.00' }], current_total_gross: null, overrun_warning: null })
    document.body.insertAdjacentHTML('beforeend', '<section id="estimate-version-2"></section>')
    const target = document.getElementById('estimate-version-2') as HTMLElement
    target.scrollIntoView = vi.fn()
    window.history.replaceState(null, '', '#estimate-version-2')
    renderLine(order('IN_PROGRESS', [{ status: 'IN_PROGRESS' }]))
    fireEvent.click(screen.getByRole('link', { name: 'KVA öffnen' }))
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    target.remove()
    window.history.replaceState(null, '', '#')
  })

  it('shows progress while work runs and has no action', () => {
    renderLine(order('IN_PROGRESS', [{ status: 'DONE' }, { status: 'IN_PROGRESS' }]))
    expect(screen.getByTestId('order-next-step')).toHaveTextContent('In Arbeit: 1 von 2 Aufgaben erledigt')
    expect(screen.queryByTestId('next-step-action')).toBeNull()
  })

  it('has no line for invoiced and cancelled orders', () => {
    renderLine(order('INVOICED', [{ status: 'DONE' }]))
    renderLine(order('CANCELLED'))
    expect(screen.queryByTestId('order-next-step')).toBeNull()
  })

  it('does not read estimates for roles that do not manage them', () => {
    authRole.role = 'TECH'
    setEstimate({ versions: [{ version: 1, status: 'SENT', sent_at: null }] })
    renderLine(order('IN_PROGRESS', [{ status: 'IN_PROGRESS' }]))
    expect(screen.getByTestId('order-next-step')).toHaveTextContent('In Arbeit: 0 von 1')
  })
})
