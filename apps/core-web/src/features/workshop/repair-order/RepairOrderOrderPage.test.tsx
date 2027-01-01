import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { WorkshopOrder } from '@/api/types'
import type { RepairOrderDocument, RepairOrderState } from '@/api/workshop-repair-order'
import { DocumentNotices } from '@/components/document/DocumentNotices'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { useMountedPageActions } from '@/features/actions/use-current-record-actions'
import { runUpdateWorkshopOrderTaskStatus } from '@/features/actions/work-order-row-actions'
import { WorkshopOrderHeader } from '@/pages/workshop/components/WorkshopOrderHeader'
import { triggerBlobDownload } from '@/lib/download'
import { registerGermanUiForTests } from '@/test/german-ui'
import { openMoreMenu } from '@/test/more-menu'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import deCommon from '../../../../../../locales/de/common.json'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import { RepairOrderCard } from './RepairOrderCard'
import { repairOrderState } from './repair-order-test-server'
import { useRepairOrderNotice } from './use-repair-order-notice'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), role: 'ADMIN' as FixtureRole }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role) }))
vi.mock('@/pages/workshop/components/OrderStatusMenu', () => ({ OrderStatusMenu: () => null }))

registerGermanUiForTests()

const text = deWorkshop.repairOrder
const MORE = deCommon.peek.moreActions
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const ORDER = {
  id: 'order-1',
  order_number: 'WO-SYNTH-1',
  status: 'INTAKE',
  customer: null,
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2020, plate: 'W-TEST 1', fuel_type: 'PETROL', vehicle_type: 'CAR' },
} as unknown as WorkshopOrder
const document = (over: Partial<RepairOrderDocument>): RepairOrderDocument => ({
  id: 'ro-1',
  status: 'SIGNED',
  channel: 'TABLET',
  signedByName: 'Alex Muster',
  signedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  priceMode: 'BY_EFFORT',
  upperLimitCents: null,
  termsVersion: null,
  hasScan: false,
  ...over,
})
let state: RepairOrderState
let posts: { url: string; body: unknown }[]

beforeEach(() => {
  mocks.role = 'ADMIN'
  state = repairOrderState()
  posts = []
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return url.endsWith('/repair-orders') ? json(200, state) : json(200, { data: [] })
    posts.push({ url, body: init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(String(init.body)) })
    return json(200, url.endsWith('/waiver') ? state : { id: 'ro-1' })
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Where() {
  return <output data-testid="where">{useLocation().search}</output>
}

function Notices() {
  const notices = useRepairOrderNotice(ORDER)
  return <DocumentNotices notices={notices} details={null} detailsEmpty />
}

function page(children: React.ReactNode) {
  renderWithQueryClient(
    <MemoryRouter initialEntries={['/workshop/orders/order-1']}>
      {children}
      <Where />
      <EntityActionConfirmHost />
    </MemoryRouter>,
  )
}

const header = (
  <WorkshopOrderHeader order={ORDER} checkInHref={null} onRequestCancel={vi.fn()} onRequestAbort={vi.fn()} onRequestIntakeUndo={vi.fn()} onRequestReopenCancelled={vi.fn()} />
)

describe('repair order on the order page (AUT-4909)', () => {
  it('opens from the menu without a check-in', async () => {
    page(header)
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled())
    openMoreMenu(MORE)
    // The entry appears once the repair order is read.
    await screen.findByRole('menuitem', { name: text.title })
    fireEvent.click(screen.getByRole('menuitem', { name: text.title }))

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('repairOrder=tablet'))
  })

  it.each([
    ['an internal order', 'ADMIN', { isInternal: true }],
    ['a mechanic', 'TECH', {}],
  ] as const)('is not in the menu for %s', async (_case, role, over) => {
    mocks.role = role
    state = repairOrderState(over)
    page(header)
    await new Promise((resolve) => setTimeout(resolve, 30))

    if (screen.queryByRole('button', { name: MORE })) openMoreMenu(MORE)
    expect(screen.queryByRole('menuitem', { name: text.title })).not.toBeInTheDocument()
  })

  it('reminds to sign, without a way to skip when it is not required', async () => {
    page(<Notices />)
    expect(await screen.findByTestId('order-repair-order-open')).toHaveTextContent(text.notice.open)

    fireEvent.click(screen.getByRole('button', { name: text.notice.sign }))

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('repairOrder=tablet'))
    expect(screen.queryByRole('button', { name: text.waiver.open })).not.toBeInTheDocument()
  })

  it('records the reason to continue without a signature when it is required', async () => {
    state = repairOrderState({ requirement: 'REQUIRED', blocksWorkStart: true })
    page(<Notices />)
    fireEvent.click(await screen.findByRole('button', { name: text.waiver.open }))
    const confirm = await screen.findByRole('button', { name: text.waiver.confirm })
    expect(confirm).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.waiver.missing)

    fireEvent.change(screen.getByLabelText(new RegExp(text.waiver.reason)), { target: { value: 'Schlüsselbox' } })
    fireEvent.click(confirm)

    await waitFor(() =>
      expect(posts).toEqual([{ url: '/api/workshop/orders/order-1/repair-orders/waiver', body: { reason: 'Schlüsselbox' } }]),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('only reminds on a required order that is already in work', async () => {
    state = repairOrderState({ requirement: 'REQUIRED', blocksWorkStart: false })
    page(<Notices />)

    expect(await screen.findByTestId('order-repair-order-open')).toHaveTextContent(text.notice.open)
    expect(screen.queryByRole('button', { name: text.waiver.open })).not.toBeInTheDocument()
  })

  it('downloads a photographed sheet under its own file type when the tab is blocked', async () => {
    state = repairOrderState({ needed: false, signed: true, documents: [document({ hasScan: true })] })
    mocks.fetch.mockImplementation(async (url: string) =>
      url.endsWith('/scan') ? new Response('jpg', { headers: { 'Content-Type': 'image/jpeg' } }) : json(200, state),
    )
    vi.spyOn(window, 'open').mockReturnValue(null)
    page(<RepairOrderCard order={ORDER} />)

    fireEvent.click(await screen.findByRole('button', { name: text.openScan }))

    await waitFor(() =>
      expect(triggerBlobDownload).toHaveBeenCalledWith(expect.anything(), `${text.fileName}-WO-SYNTH-1.jpg`),
    )
  })

  it('shows no reminder when nothing is needed', async () => {
    state = repairOrderState({ needed: false, approvedEstimate: true })
    page(<Notices />)
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(screen.queryByTestId('order-repair-order-open')).not.toBeInTheDocument()
  })

  it('asks for the reason when starting work is refused, then repeats the change', async () => {
    const mutate = vi
      .fn()
      .mockRejectedValueOnce({ response: { status: 409, data: { code: 'WORKSHOP_REPAIR_ORDER_REQUIRED' } } })
      .mockResolvedValue(undefined)
    page(null)

    const saved = await runUpdateWorkshopOrderTaskStatus('order-1', 'task-1', 'IN_PROGRESS', mutate, ((key: string) => key) as TFunction<'workshop'>)
    expect(saved).toBe(false)
    fireEvent.change(await screen.findByLabelText(new RegExp(text.waiver.reason)), { target: { value: 'Telefonisch' } })
    fireEvent.click(screen.getByRole('button', { name: text.waiver.confirm }))

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
    expect(posts).toHaveLength(1)
  })

  it('lists signed and printed documents and uploads the scan of a printed one', async () => {
    state = repairOrderState({
      needed: false,
      signed: true,
      documents: [
        document({ id: 'ro-2', status: 'PRINTED', channel: 'PAPER', signedByName: null, signedAt: null }),
        document({ hasScan: true }),
      ],
    })
    page(<RepairOrderCard order={ORDER} />)
    await screen.findByTestId('repair-order-card')

    expect(screen.getAllByRole('button', { name: text.openPdf })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: text.openScan })).toHaveLength(1)
    expect(screen.getByRole('button', { name: text.signNew })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: text.scan.open }))
    const save = await screen.findByRole('button', { name: text.scan.save })
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(text.scan.missing.file)
    const file = new File(['scan'], 'blatt.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText(new RegExp('Scan oder Foto')), { target: { files: [file] } })
    fireEvent.click(save)

    await waitFor(() =>
      expect(posts).toEqual([
        {
          url: '/api/workshop/orders/order-1/repair-orders/ro-2/scan',
          body: { file: expect.any(File), signedByName: 'Alex Muster' },
        },
      ]),
    )
  })

  it('offers the files and the scan upload of each document in Cmd+K', async () => {
    state = repairOrderState({
      needed: false,
      signed: true,
      documents: [
        document({ id: 'ro-2', status: 'PRINTED', channel: 'PAPER', signedByName: null, signedAt: null }),
        document({ hasScan: true }),
      ],
    })
    page(
      <>
        <RepairOrderCard order={ORDER} />
        <Palette />
      </>,
    )
    await screen.findByTestId('repair-order-card')

    const labels = () => screen.getAllByTestId('palette-entry').map((entry) => entry.textContent)
    await waitFor(() => expect(labels().filter((label) => label?.startsWith(`${text.openPdf}: `))).toHaveLength(2))
    expect(labels().filter((label) => label?.startsWith(`${text.openScan}: ${text.status.SIGNED}`))).toHaveLength(1)
    expect(labels().filter((label) => label?.startsWith(`${text.scan.open}: ${text.status.PRINTED}`))).toHaveLength(1)
  })
})

function Palette() {
  return (
    <ul>
      {useMountedPageActions().map((entry) => (
        <li key={entry.id} data-testid="palette-entry">
          {entry.label}
        </li>
      ))}
    </ul>
  )
}
