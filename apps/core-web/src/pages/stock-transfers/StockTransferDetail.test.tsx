import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deEnums from '../../../../../locales/de/enums.json'
import deErrors from '../../../../../locales/de/errors.json'
import deInventory from '../../../../../locales/de/inventory.json'
import { accessForRole } from '@/access/test-access'
import type { StockTransfer } from '@/api/stock-transfers'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { throwHttpError } from '@/lib/error-utils'
import { formatDateTime, formatNumber } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import StockTransferDetail from './StockTransferDetail'

registerGermanUiForTests()

const detail = deInventory.stockTransfers.detail
const actions = deInventory.actions

const apiMocks = vi.hoisted(() => ({
  useAccess: vi.fn(),
  useAuth: vi.fn(),
  useAuthSession: vi.fn(),
  useMySites: vi.fn(),
  switchSite: vi.fn(),
  useInventory: vi.fn(),
  useInventoryStockByLocation: vi.fn(),
  useInventoryItem: vi.fn(),
  useInventoryStockAtSite: vi.fn(),
  useLocations: vi.fn(),
  useStockTransfer: vi.fn(),
  useStockTransferHistory: vi.fn(),
  useApproveStockTransfer: vi.fn(),
  useRejectStockTransfer: vi.fn(),
  useCancelStockTransfer: vi.fn(),
  useShipStockTransfer: vi.fn(),
  useReceiveStockTransfer: vi.fn(),
  useReturnStockTransfer: vi.fn(),
  useFoundStockTransfer: vi.fn(),
  useWriteOffStockTransfer: vi.fn(),
  useAcceptReturnStockTransfer: vi.fn(),
  useUpdateStockTransfer: vi.fn(),
  generateId: vi.fn(),
  downloadDocument: vi.fn(),
  triggerDownload: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: apiMocks.useAccess }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: apiMocks.useAuth }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: apiMocks.useAuthSession }))
vi.mock('@/api/sites', () => ({
  useMySites: apiMocks.useMySites,
  useSetActiveSite: () => ({ isPending: false, mutateAsync: apiMocks.switchSite }),
}))
vi.mock('@/api/inventory', () => ({
  useInventory: apiMocks.useInventory,
  useInventoryStockByLocation: apiMocks.useInventoryStockByLocation,
  useInventoryItem: apiMocks.useInventoryItem,
  useInventoryStockAtSite: apiMocks.useInventoryStockAtSite,
}))
vi.mock('@/api/locations', () => ({ useLocations: apiMocks.useLocations }))
vi.mock('@/api/stock-transfers', () => ({
  useStockTransfer: apiMocks.useStockTransfer,
  useStockTransferHistory: apiMocks.useStockTransferHistory,
  useApproveStockTransfer: apiMocks.useApproveStockTransfer,
  useRejectStockTransfer: apiMocks.useRejectStockTransfer,
  useCancelStockTransfer: apiMocks.useCancelStockTransfer,
  useShipStockTransfer: apiMocks.useShipStockTransfer,
  useReceiveStockTransfer: apiMocks.useReceiveStockTransfer,
  useReturnStockTransfer: apiMocks.useReturnStockTransfer,
  useFoundStockTransfer: apiMocks.useFoundStockTransfer,
  useWriteOffStockTransfer: apiMocks.useWriteOffStockTransfer,
  useAcceptReturnStockTransfer: apiMocks.useAcceptReturnStockTransfer,
  useUpdateStockTransfer: apiMocks.useUpdateStockTransfer,
  downloadStockTransferDocument: apiMocks.downloadDocument,
}))
vi.mock('@/components/workshop/WorkshopOrderPicker', () => ({ WorkshopOrderPicker: () => null }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: apiMocks.triggerDownload }))
vi.mock('@/lib/id', () => ({ generateId: apiMocks.generateId }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

type TransferLine = StockTransfer['lines'][number]
type Role = 'OWNER' | 'ADMIN' | 'SALES' | 'TECH'

const FROM_SITE = 'site-from'
const TO_SITE = 'site-to'
const emDash = deInventory.shared.emDash

const baseLine: TransferLine = {
  id: 'line-1',
  catalogItemId: 'cat-1',
  sku: null,
  name: null,
  unit: 'pcs',
  requestedQty: '5.000',
  approvedQty: '4.000',
  shippedQty: '0.000',
  receivedQty: '0.000',
  returnedQty: '0.000',
  missingQty: '0',
  lostQty: '0',
  returningQty: '0.000',
  blockedQty: '0.000',
  wrongItemNote: null,
  sourceLocationId: null,
  destLocationId: null,
  fromBinCode: null,
  fromBinName: null,
  toBinCode: null,
  toBinName: null,
  sourceBins: null,
  availableQty: null,
  availableByBin: null,
}

const baseTransfer: StockTransfer = {
  id: 'transfer-1',
  transferNumber: 'ST-2026-0001',
  fromSiteId: FROM_SITE,
  fromSiteName: 'Werkstatt Nord',
  toSiteId: TO_SITE,
  toSiteName: 'Werkstatt Süd',
  status: 'REQUESTED',
  version: 7,
  requestedByUserId: 'requester-1',
  requestedByMe: false,
  approvedByUserId: null,
  shippedByUserId: null,
  receivedByUserId: null,
  rejectReason: null,
  cancelReason: null,
  returnReason: null,
  note: null,
  neededBy: null,
  workshopOrderId: null,
  workshopOrderNumber: null,
  createdAt: '2026-03-04T10:30:00.000Z',
  updatedAt: '2026-03-04T10:30:00.000Z',
  lines: [baseLine],
}

const locations = [
  { id: 'bin-1', code: 'A-1', name: 'Regal 1', type: 'bin' },
  { id: 'bin-2', code: 'A-2', name: 'Regal 2', type: 'bin' },
  { id: 'wh-1', code: 'W-1', name: 'Hauptlager', type: 'warehouse' },
]

const inventoryItems = [{ id: 'cat-1', sku: 'BRK-001', name: 'Bremsbelag' }]

function stockRow(id: string, code: string, name: string, onHand: number, reserved = 0) {
  return {
    location_id: id,
    location_code: code,
    location_name: name,
    quantity_on_hand: onHand,
    quantity_reserved: reserved,
    last_movement_at: null,
    transfer_reservations: [],
  }
}

const defaultStocks = [
  stockRow('bin-1', 'A-1', 'Regal 1', 8),
  stockRow('bin-2', 'A-2', 'Regal 2', 3),
]

interface Scenario {
  transfer?: Partial<StockTransfer>
  lines?: TransferLine[]
  role?: Role | null
  activeSiteId?: string | null
  memberSiteIds?: string[]
  catalog?: typeof inventoryItems
  stocks?: ReturnType<typeof stockRow>[]
  defaultLocationIds?: string[]
}

function createMutation() {
  return { mutateAsync: vi.fn().mockResolvedValue(undefined), isPending: false }
}

function setup(scenario: Scenario = {}) {
  const mutations = {
    approve: createMutation(),
    reject: createMutation(),
    cancel: createMutation(),
    ship: createMutation(),
    receive: { mutateAsync: vi.fn().mockResolvedValue({ jobReservation: null }), isPending: false },
    return: createMutation(),
    found: createMutation(),
    writeOff: createMutation(),
    acceptReturn: createMutation(),
    update: createMutation(),
  }
  const transfer: StockTransfer = {
    ...baseTransfer,
    ...scenario.transfer,
    // Part labels now come from the API on each line (AUT-1679).
    lines: (scenario.lines ?? baseTransfer.lines).map((line) => {
      const item = (scenario.catalog ?? inventoryItems).find((entry) => entry.id === line.catalogItemId)
      // A shipped transfer built from the default line has its approved quantity on the way.
      const shipped = !scenario.lines && scenario.transfer?.status === 'SHIPPED' ? { shippedQty: line.approvedQty } : {}
      return { ...line, ...shipped, sku: item?.sku ?? null, name: item?.name ?? null }
    }),
  }

  apiMocks.useAccess.mockReturnValue(accessForRole(scenario.role === undefined ? 'ADMIN' : scenario.role))
  apiMocks.useAuth.mockReturnValue({ user: { uid: 'firebase-uid', email: 'u@example.test' } })
  apiMocks.useAuthSession.mockReturnValue({
    data: {
      userId: 'session-user',
      activeRole: scenario.role === undefined ? 'ADMIN' : scenario.role,
      activeSiteId: scenario.activeSiteId === undefined ? FROM_SITE : scenario.activeSiteId,
    },
  })
  apiMocks.useMySites.mockReturnValue({
    data: (scenario.memberSiteIds ?? [FROM_SITE, TO_SITE]).map((id) => ({ id })),
  })
  apiMocks.useLocations.mockReturnValue({ data: locations })
  apiMocks.useInventoryStockByLocation.mockImplementation(() => ({
    data: scenario.stocks ?? defaultStocks,
    isError: false,
  }))
  apiMocks.useInventoryItem.mockReturnValue({
    data: {
      default_locations: (scenario.defaultLocationIds ?? []).map((id) => ({
        warehouse_root_id: null,
        location_id: id,
      })),
    },
  })
  apiMocks.useStockTransfer.mockReturnValue({ data: transfer, isLoading: false, error: null })
  apiMocks.useStockTransferHistory.mockReturnValue({ data: [], isLoading: false, error: null })
  apiMocks.useApproveStockTransfer.mockReturnValue(mutations.approve)
  apiMocks.useRejectStockTransfer.mockReturnValue(mutations.reject)
  apiMocks.useCancelStockTransfer.mockReturnValue(mutations.cancel)
  apiMocks.useShipStockTransfer.mockReturnValue(mutations.ship)
  apiMocks.useReceiveStockTransfer.mockReturnValue(mutations.receive)
  apiMocks.useReturnStockTransfer.mockReturnValue(mutations.return)
  apiMocks.useFoundStockTransfer.mockReturnValue(mutations.found)
  apiMocks.useWriteOffStockTransfer.mockReturnValue(mutations.writeOff)
  apiMocks.useAcceptReturnStockTransfer.mockReturnValue(mutations.acceptReturn)
  apiMocks.useUpdateStockTransfer.mockReturnValue(mutations.update)
  apiMocks.useInventory.mockReturnValue({ data: undefined, isFetching: false })
  apiMocks.useInventoryStockAtSite.mockReturnValue({ data: undefined })
  apiMocks.generateId.mockReturnValue('idem-key-1')

  return mutations
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/stock-transfers/transfer-1']}>
      <Routes>
        <Route path="/stock-transfers/:id" element={<StockTransferDetail />} />
      </Routes>
    </MemoryRouter>,
  )
}

function lineRow(sku = 'BRK-001') {
  return screen.getByText(sku).closest('tr') as HTMLElement
}

function pickOption(trigger: HTMLElement, optionName: string) {
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('option', { name: optionName }))
}

const originalInnerWidth = window.innerWidth

/** useIsMobile reads window.innerWidth on mount, so list mode needs a phone width before the render. */
function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
}

afterEach(() => {
  cleanup()
  setViewportWidth(originalInnerWidth)
  vi.clearAllMocks()
})

describe('StockTransferDetail', () => {
  beforeEach(() => {
    setup()
  })

  describe('history timeline (AUT-1681)', () => {
    it('WHEN a cancelled step has no recorded actor and time THEN it shows Unbekannt and Zeit nicht erfasst', async () => {
      setup({})
      apiMocks.useStockTransferHistory.mockReturnValue({
        data: [
          { id: 'requested', kind: 'REQUESTED', occurredAt: '2026-12-01T08:00:00.000Z', actorName: 'Ben Maier', reason: null, lines: [] },
          { id: 'cancelled', kind: 'CANCELLED', occurredAt: null, actorName: null, reason: 'Kein Bedarf', lines: [] },
        ],
        isLoading: false,
        error: null,
      })
      renderPage()

      const cancelled = await screen.findByTestId('transfer-history-CANCELLED')
      expect(cancelled).toHaveTextContent(detail.history.actorUnknown)
      expect(cancelled).toHaveTextContent(detail.history.timeUnknown)
    })
  })

  describe('loading, not found and header', () => {
    // Regression: the loading state was a bare text block instead of a skeleton.
    it('WHEN the stock transfer is loading THEN a Skeleton is shown instead of the loading text', async () => {
      apiMocks.useStockTransfer.mockReturnValue({ data: undefined, isLoading: true, error: null })
      const { container } = renderPage()

      expect(await screen.findByRole('status')).toHaveTextContent(detail.loading)
      expect(container.querySelector('.animate-pulse')).not.toBeNull()
      expect(screen.queryByText(detail.notFound)).not.toBeInTheDocument()
    })

    it('shows not found on a query error even when stale data exists', () => {
      apiMocks.useStockTransfer.mockReturnValue({
        data: baseTransfer,
        isLoading: false,
        error: new Error('boom'),
      })
      renderPage()

      expect(screen.getByText(detail.notFound)).toBeInTheDocument()
      expect(screen.queryByText(baseTransfer.transferNumber)).not.toBeInTheDocument()
    })

    it('shows not found when there is no transfer', () => {
      apiMocks.useStockTransfer.mockReturnValue({ data: undefined, isLoading: false, error: null })
      renderPage()

      expect(screen.getByText(detail.notFound)).toBeInTheDocument()
    })

    it('loads the transfer by route id', () => {
      renderPage()

      expect(apiMocks.useStockTransfer).toHaveBeenCalledWith('transfer-1')
      expect(apiMocks.useApproveStockTransfer).toHaveBeenCalledWith('transfer-1')
      expect(apiMocks.useInventory).not.toHaveBeenCalled()
    })

    it('renders number, status badge, request date and the back link', () => {
      renderPage()

      const heading = screen.getByRole('heading', { level: 1 })
      expect(within(heading).getByText(baseTransfer.transferNumber, { exact: false })).toBeInTheDocument()
      expect(within(heading).getByText(deEnums.status.REQUESTED)).toBeInTheDocument()
      expect(
        screen.getByText(
          detail.requestedAt.replace('{{date}}', formatDateTime(baseTransfer.createdAt)),
        ),
      ).toBeInTheDocument()
      expect(screen.getByRole('link', { name: detail.backAriaLabel })).toHaveAttribute(
        'href',
        '/stock-transfers',
      )
    })
  })

  describe('route card', () => {
    it('shows site names and no reasons by default', () => {
      renderPage()

      expect(screen.getByText(detail.routeTitle)).toBeInTheDocument()
      expect(screen.getByText('Werkstatt Nord')).toBeInTheDocument()
      expect(screen.getByText('Werkstatt Süd')).toBeInTheDocument()
      expect(screen.queryByText(detail.rejectReason)).not.toBeInTheDocument()
      expect(screen.queryByText(detail.cancelReason)).not.toBeInTheDocument()
      expect(screen.queryByText(detail.returnReasonLabel)).not.toBeInTheDocument()
    })

    it('falls back to site ids when names are missing', () => {
      setup({ transfer: { fromSiteName: null, toSiteName: null } })
      renderPage()

      expect(screen.getByText(FROM_SITE)).toBeInTheDocument()
      expect(screen.getByText(TO_SITE)).toBeInTheDocument()
    })

    it('shows the reject and cancel reasons when present', () => {
      setup({ transfer: { rejectReason: 'Zu teuer', cancelReason: 'Doch nicht nötig' } })
      renderPage()

      expect(screen.getByText(detail.rejectReason)).toBeInTheDocument()
      expect(screen.getByText('Zu teuer')).toBeInTheDocument()
      expect(screen.getByText(detail.cancelReason)).toBeInTheDocument()
      expect(screen.getByText('Doch nicht nötig')).toBeInTheDocument()
    })
  })

  describe('request context (AUT-1670)', () => {
    it('shows note, needed-by date and the workshop order as a link', () => {
      setup({
        transfer: {
          note: 'Kunde holt morgen früh ab',
          neededBy: '2026-12-15',
          workshopOrderId: 'order-9',
          workshopOrderNumber: 'WA-1009',
        },
      })
      renderPage()

      expect(screen.getByText(detail.note)).toBeInTheDocument()
      expect(screen.getByText('Kunde holt morgen früh ab')).toBeInTheDocument()
      expect(screen.getByText(detail.neededBy)).toBeInTheDocument()
      expect(screen.getByText('15.12.2026')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'WA-1009' })).toHaveAttribute('href', '/workshop/orders/order-9')
    })

    it('never shows the internal order id when the order number is unknown', () => {
      setup({ transfer: { workshopOrderId: 'order-uuid-9', workshopOrderNumber: null } })
      renderPage()

      expect(screen.queryByText('order-uuid-9')).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'order-uuid-9' })).not.toBeInTheDocument()
    })

    it('shows none of the context fields for a request without them', () => {
      renderPage()

      expect(screen.queryByText(detail.note)).not.toBeInTheDocument()
      expect(screen.queryByText(detail.neededBy)).not.toBeInTheDocument()
      expect(screen.queryByText(detail.workshopOrder)).not.toBeInTheDocument()
    })
  })

  describe('lines table', () => {
    it('renders the column headers', () => {
      renderPage()

      // The availability column only appears while the API sends source-site stock (AUT-1671).
      const { available, missing, lost, ...alwaysShown } = detail.columns
      for (const label of Object.values(alwaysShown)) {
        expect(screen.getByRole('columnheader', { name: label })).toBeInTheDocument()
      }
      expect(screen.queryByRole('columnheader', { name: available })).not.toBeInTheDocument()
      // Only shown once something is under clarification or written off (AUT-3542).
      expect(screen.queryByRole('columnheader', { name: missing })).not.toBeInTheDocument()
      expect(screen.queryByRole('columnheader', { name: lost })).not.toBeInTheDocument()
    })

    it('renders sku, name and formatted quantities per line', () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: [
          {
            ...baseLine,
            requestedQty: '5.000',
            approvedQty: '4.500',
            shippedQty: '3.000',
            receivedQty: '1.000',
            returnedQty: 'n/a',
            missingQty: '0',
            lostQty: '0',
          },
        ],
      })
      renderPage()

      const row = lineRow()
      expect(within(row).getByText('Bremsbelag')).toBeInTheDocument()
      const cells = within(row).getAllByRole('cell')
      expect(cells[1]).toHaveTextContent(formatNumber(5))
      expect(cells[2]).toHaveTextContent(formatNumber(4.5))
      expect(cells[3]).toHaveTextContent(formatNumber(3))
      expect(cells[4]).toHaveTextContent(formatNumber(1))
      // non-numeric quantities are shown unchanged
      expect(cells[5]).toHaveTextContent('n/a')
    })

    it('AUT-1676: shows the open quantity per line and the partial-receipt badge', () => {
      setup({
        transfer: { status: 'SHIPPED' },
        lines: [{ ...baseLine, shippedQty: '3.000', receivedQty: '2.000', returnedQty: '0.000' }],
      })
      renderPage()

      expect(within(lineRow()).getAllByRole('cell')[6]).toHaveTextContent(formatNumber(1))
      expect(screen.getAllByText(/Teilweise empfangen|Partially received/).length).toBeGreaterThan(0)
    })

    it('falls back to the catalog item id and omits the name when the line has no part label', () => {
      setup({ catalog: [] })
      renderPage()

      expect(screen.getByText('cat-1')).toBeInTheDocument()
      expect(screen.queryByText('Bremsbelag')).not.toBeInTheDocument()
    })

    it('shows dashes for bins when the line has none', () => {
      renderPage()

      const cells = within(lineRow()).getAllByRole('cell')
      expect(cells[7]).toHaveTextContent(emDash)
      expect(cells[8]).toHaveTextContent(emDash)
    })

    it('hides the source bin without membership of the source site', () => {
      setup({
        memberSiteIds: [TO_SITE],
        lines: [{ ...baseLine, sourceLocationId: 'bin-1' }],
      })
      renderPage()

      const cells = within(lineRow()).getAllByRole('cell')
      expect(cells[7]).toHaveTextContent(emDash)
      expect(cells[7]).not.toHaveTextContent('A-1')
    })

    it('labels bins from the loaded locations and falls back to the raw id', () => {
      setup({
        role: 'ADMIN',
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine, sourceLocationId: 'bin-1', destLocationId: 'bin-unknown' }],
      })
      renderPage()

      const cells = within(lineRow()).getAllByRole('cell')
      expect(cells[7]).toHaveTextContent('A-1 — Regal 1')
      expect(cells[8]).toHaveTextContent('bin-unknown')
    })

    it('AUT-909: shows the API bin codes for source and destination instead of raw ids', () => {
      setup({
        lines: [
          {
            ...baseLine,
            sourceLocationId: '5814c62c-0000-4000-8000-000000000001',
            fromBinCode: 'QA-BIN-MAIN-01',
            fromBinName: 'Main Bin',
            destLocationId: '5814c62c-0000-4000-8000-000000000002',
            toBinCode: 'QA-BIN-GRZ-01',
            toBinName: 'Graz Bin',
          },
        ],
      })
      renderPage()

      const cells = within(lineRow()).getAllByRole('cell')
      expect(cells[7]).toHaveTextContent('QA-BIN-MAIN-01 — Main Bin')
      expect(cells[7]).not.toHaveTextContent('5814c62c')
      expect(cells[8]).toHaveTextContent('QA-BIN-GRZ-01 — Graz Bin')
      expect(cells[8]).not.toHaveTextContent('5814c62c')
    })

    it('shows the raw source bin id while locations are not loaded', () => {
      setup({ lines: [{ ...baseLine, sourceLocationId: 'bin-1' }] })
      apiMocks.useLocations.mockReturnValue({ data: undefined })
      renderPage()

      expect(within(lineRow()).getAllByRole('cell')[7]).toHaveTextContent('bin-1')
    })

    it('loads locations only while approve, ship or receive controls are visible', () => {
      renderPage()
      expect(apiMocks.useLocations).toHaveBeenLastCalledWith({ enabled: true })

      cleanup()
      setup({ role: 'SALES' })
      renderPage()
      expect(apiMocks.useLocations).toHaveBeenLastCalledWith({ enabled: false })

      cleanup()
      setup({ transfer: { status: 'APPROVED' } })
      renderPage()
      expect(apiMocks.useLocations).toHaveBeenLastCalledWith({ enabled: true })

      cleanup()
      setup({ transfer: { status: 'SHIPPED' }, activeSiteId: TO_SITE })
      renderPage()
      expect(apiMocks.useLocations).toHaveBeenLastCalledWith({ enabled: true })
    })
  })

  describe('header actions by status and role', () => {
    it('offers approve, reject and cancel to an admin of the source site', () => {
      renderPage()

      expect(screen.getByRole('button', { name: actions.approve })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: actions.reject })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: actions.cancelTransferTrigger })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.ship })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.receiveStock })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.returnUnreceived })).not.toBeInTheDocument()
    })

    it('offers only cancel to the requester without an admin role', () => {
      setup({ role: 'SALES', transfer: { requestedByMe: true } })
      renderPage()

      expect(screen.getByRole('button', { name: actions.cancelTransferTrigger })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.approve })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.reject })).not.toBeInTheDocument()
    })

    it('offers no actions to a non-admin who did not request the transfer', () => {
      setup({ role: 'SALES' })
      renderPage()

      expect(screen.queryByRole('button', { name: actions.approve })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.reject })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.cancelTransferTrigger })).not.toBeInTheDocument()
    })

    it('offers ship but not approve on an approved transfer at the active source site', () => {
      setup({ transfer: { status: 'APPROVED' } })
      renderPage()

      expect(screen.getByRole('button', { name: actions.ship })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: actions.cancelTransferTrigger })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.approve })).not.toBeInTheDocument()
    })

    it('offers receive and return on a shipped transfer at the active destination site', () => {
      setup({ transfer: { status: 'SHIPPED' }, activeSiteId: TO_SITE })
      renderPage()

      expect(screen.getByRole('button', { name: actions.receiveStock })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: actions.returnUnreceived })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.cancelTransferTrigger })).not.toBeInTheDocument()
    })

    it('offers return but not receive on a shipped transfer while another site is active', () => {
      setup({ transfer: { status: 'SHIPPED' }, activeSiteId: 'site-other' })
      renderPage()

      expect(screen.getByRole('button', { name: actions.returnUnreceived })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.receiveStock })).not.toBeInTheDocument()
    })

    it('offers no actions on finished transfers', () => {
      setup({ transfer: { status: 'COMPLETED' } })
      renderPage()

      expect(screen.queryByRole('button', { name: actions.ship })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.receiveStock })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.returnUnreceived })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.cancelTransferTrigger })).not.toBeInTheDocument()
    })

    it('disables the pending action buttons', () => {
      const mutations = setup()
      mutations.approve.isPending = true
      renderPage()

      const approve = screen.getByRole('button', { name: actions.approve })
      expect(approve).toBeDisabled()
      expect(approve).toHaveAttribute('aria-busy', 'true')
    })
  })

  describe('packing slip and delivery note (AUT-1684)', () => {
    const packingSlip = actions.printPackingSlip
    const deliveryNote = actions.printDeliveryNote

    it('downloads the packing slip of an approved transfer for a member of the source site', async () => {
      const blob = new Blob(['%PDF'])
      apiMocks.downloadDocument.mockResolvedValue(blob)
      setup({ transfer: { status: 'APPROVED' } })
      renderPage()

      expect(screen.queryByRole('button', { name: deliveryNote })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: packingSlip }))

      await waitFor(() => expect(apiMocks.triggerDownload).toHaveBeenCalledWith(blob, 'packing-slip-ST-2026-0001.pdf'))
      expect(apiMocks.downloadDocument).toHaveBeenCalledWith('transfer-1', 'packing-slip')
    })

    it('downloads the delivery note once shipped, also for a destination-only member', async () => {
      const blob = new Blob(['%PDF'])
      apiMocks.downloadDocument.mockResolvedValue(blob)
      setup({ transfer: { status: 'SHIPPED' }, activeSiteId: TO_SITE, memberSiteIds: [TO_SITE] })
      renderPage()

      expect(screen.queryByRole('button', { name: packingSlip })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: deliveryNote }))

      await waitFor(() => expect(apiMocks.triggerDownload).toHaveBeenCalledWith(blob, 'delivery-note-ST-2026-0001.pdf'))
      expect(apiMocks.downloadDocument).toHaveBeenCalledWith('transfer-1', 'delivery-note')
    })

    it('offers the delivery note on a completed transfer and no document on a requested one', () => {
      setup({ transfer: { status: 'COMPLETED' } })
      renderPage()
      expect(screen.getByRole('button', { name: deliveryNote })).toBeInTheDocument()
      cleanup()

      setup({ transfer: { status: 'REQUESTED' } })
      renderPage()
      expect(screen.queryByRole('button', { name: packingSlip })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: deliveryNote })).not.toBeInTheDocument()
    })

    it('hides the packing slip without membership on the source site and without a role', () => {
      setup({ transfer: { status: 'APPROVED' }, memberSiteIds: [TO_SITE] })
      renderPage()
      expect(screen.queryByRole('button', { name: packingSlip })).not.toBeInTheDocument()
      cleanup()

      setup({ transfer: { status: 'APPROVED' }, role: null })
      renderPage()
      expect(screen.queryByRole('button', { name: packingSlip })).not.toBeInTheDocument()
    })

    it('shows the failure and offers the button again when the PDF cannot be created', async () => {
      apiMocks.downloadDocument.mockRejectedValue(new Error('PDF down'))
      setup({ transfer: { status: 'APPROVED' } })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: packingSlip }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail.documentError))
      expect(apiMocks.triggerDownload).not.toHaveBeenCalled()
      await waitFor(() => expect(screen.getByRole('button', { name: packingSlip })).toBeEnabled())
    })
  })

  describe('site switch hints', () => {
    it.each([
      { status: 'APPROVED', active: TO_SITE, name: 'Werkstatt Nord', expected: FROM_SITE },
      { status: 'SHIPPED', active: FROM_SITE, name: 'Werkstatt Süd', expected: TO_SITE },
    ] as const)(
      'WHEN the $status hint button is clicked THEN it switches to $expected',
      ({ status, active, name, expected }) => {
        apiMocks.switchSite.mockResolvedValue({})
        setup({ transfer: { status }, activeSiteId: active })
        renderPage()

        fireEvent.click(screen.getByRole('button', { name: detail.switchSiteAction.replace('{{site}}', name) }))
        expect(apiMocks.switchSite).toHaveBeenCalledWith(expected)
      },
    )

    it('WHEN the switch fails THEN an error toast is shown', async () => {
      apiMocks.switchSite.mockRejectedValue(new Error('boom'))
      setup({ transfer: { status: 'SHIPPED' }, activeSiteId: FROM_SITE })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: detail.switchSiteAction.replace('{{site}}', 'Werkstatt Süd') }))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String)))
    })

    it('uses the generic button label when the site has no name', () => {
      setup({ transfer: { status: 'SHIPPED', toSiteName: null }, activeSiteId: FROM_SITE })
      renderPage()

      expect(screen.getByRole('button', { name: detail.switchSiteActionFallback })).toBeInTheDocument()
    })

    it('asks to switch to the source site before shipping, with the site name', () => {
      setup({ transfer: { status: 'APPROVED' }, activeSiteId: TO_SITE })
      renderPage()

      expect(
        screen.getByText(detail.switchToSourceSite.replace('{{site}}', 'Werkstatt Nord')),
      ).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.ship })).not.toBeInTheDocument()
    })

    it('uses the fallback label when the source site has no name', () => {
      setup({ transfer: { status: 'APPROVED', fromSiteName: null }, activeSiteId: TO_SITE })
      renderPage()

      expect(
        screen.getByText(
          detail.switchToSourceSite.replace('{{site}}', detail.switchToSourceSiteFallback),
        ),
      ).toBeInTheDocument()
    })

    it('asks to switch to the destination site before receiving, with name or fallback', () => {
      setup({ transfer: { status: 'SHIPPED' }, activeSiteId: FROM_SITE })
      renderPage()
      expect(
        screen.getByText(detail.switchToDestSite.replace('{{site}}', 'Werkstatt Süd')),
      ).toBeInTheDocument()

      cleanup()
      setup({ transfer: { status: 'SHIPPED', toSiteName: null }, activeSiteId: FROM_SITE })
      renderPage()
      expect(
        screen.getByText(
          detail.switchToDestSite.replace('{{site}}', detail.switchToDestSiteFallback),
        ),
      ).toBeInTheDocument()
    })

    it('shows no hint without membership or when the right site is active', () => {
      setup({ transfer: { status: 'APPROVED' }, activeSiteId: FROM_SITE })
      renderPage()
      expect(screen.queryByText(/Wechseln Sie den aktiven Standort/)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /wechseln/ })).not.toBeInTheDocument()

      cleanup()
      setup({ transfer: { status: 'APPROVED' }, activeSiteId: TO_SITE, memberSiteIds: [TO_SITE] })
      renderPage()
      expect(screen.queryByText(/Wechseln Sie den aktiven Standort/)).not.toBeInTheDocument()
    })
  })

  describe('availability at the source site (AUT-1671)', () => {
    const shortLine: TransferLine = {
      ...baseLine,
      requestedQty: '100.000',
      approvedQty: '0.000',
      availableQty: '5.000',
      availableByBin: [{ locationId: 'bin-1', code: 'A-1', name: 'Regal 1', qty: '5.000' }],
    }

    it('shows the available stock per position and bin with a warning when short', () => {
      setup({ transfer: { status: 'REQUESTED' }, lines: [shortLine] })
      renderPage()

      const cell = within(lineRow()).getByTestId('line-availability')
      expect(cell).toHaveTextContent('Nur 5 von 100 verfügbar')
      expect(cell).toHaveTextContent('A-1: 5')
    })

    it('asks before approving more than is available and offers the available quantity', async () => {
      const mutations = setup({ transfer: { status: 'REQUESTED' }, lines: [shortLine] })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.approve }))
      const dialog = screen.getByRole('alertdialog')
      expect(within(dialog).getByText('BRK-001: 5 von 100 verfügbar')).toBeInTheDocument()
      expect(mutations.approve.mutateAsync).not.toHaveBeenCalled()

      fireEvent.click(within(dialog).getByRole('button', { name: detail.approveShortfall.partial }))

      await waitFor(() =>
        expect(mutations.approve.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          lines: [{ id: 'line-1', approvedQty: 5 }],
        }),
      )
    })

    it('approves the full quantity when the approver confirms anyway', async () => {
      const mutations = setup({ transfer: { status: 'REQUESTED' }, lines: [shortLine] })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.approve }))
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: detail.approveShortfall.force }),
      )

      await waitFor(() =>
        expect(mutations.approve.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          lines: [{ id: 'line-1', approvedQty: 100 }],
        }),
      )
    })

    it('offers no partial approval when nothing is available and keeps the request on back', () => {
      const mutations = setup({
        transfer: { status: 'REQUESTED' },
        lines: [{ ...shortLine, availableQty: '0.000', availableByBin: [] }],
      })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.approve }))
      const dialog = screen.getByRole('alertdialog')
      expect(
        within(dialog).queryByRole('button', { name: detail.approveShortfall.partial }),
      ).not.toBeInTheDocument()
      fireEvent.click(within(dialog).getByRole('button', { name: detail.approveShortfall.back }))
      expect(mutations.approve.mutateAsync).not.toHaveBeenCalled()
    })

    it('approves straight away when enough is available', async () => {
      const mutations = setup({
        transfer: { status: 'REQUESTED' },
        lines: [{ ...shortLine, requestedQty: '3.000' }],
      })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.approve }))

      await waitFor(() =>
        expect(mutations.approve.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          lines: [{ id: 'line-1', approvedQty: 3 }],
        }),
      )
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })

  describe('approve, reject and cancel', () => {
    it('approves with the expected version and reports success', async () => {
      const mutations = setup()
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.approve }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.approved))
      expect(mutations.approve.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        lines: [{ id: 'line-1', approvedQty: 5 }],
      })
    })

    it('sends the typed partial quantity and the chosen source bin', async () => {
      const mutations = setup()
      renderPage()

      fireEvent.change(screen.getByLabelText(/Freigeben: BRK-001/), { target: { value: '2' } })
      fireEvent.click(screen.getByRole('combobox'))
      fireEvent.click(await screen.findByRole('option', { name: /A-2/ }))
      fireEvent.click(screen.getByRole('button', { name: actions.approve }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.approved))
      expect(mutations.approve.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        lines: [{ id: 'line-1', approvedQty: 2, sourceLocationId: 'bin-2' }],
      })
    })

    it('sends 0 for a position that is not delivered', async () => {
      const mutations = setup()
      renderPage()

      fireEvent.change(screen.getByLabelText(/Freigeben: BRK-001/), { target: { value: '0' } })
      fireEvent.click(screen.getByRole('button', { name: actions.approve }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.approved))
      expect(mutations.approve.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        lines: [{ id: 'line-1', approvedQty: 0 }],
      })
    })

    it.each(['6', '-1', '', '1.2345'])('rejects the approve quantity "%s" without calling the API', (value) => {
      const mutations = setup()
      renderPage()

      fireEvent.change(screen.getByLabelText(/Freigeben: BRK-001/), { target: { value } })
      fireEvent.click(screen.getByRole('button', { name: actions.approve }))

      expect(toast.error).toHaveBeenCalledWith(detail.toast.approveQtyInvalid)
      expect(mutations.approve.mutateAsync).not.toHaveBeenCalled()
    })

    it('hides the source bin select and skips locations when the active site is not the source site', () => {
      setup({ activeSiteId: TO_SITE })
      renderPage()

      expect(screen.getByLabelText(/Freigeben: BRK-001/)).toBeInTheDocument()
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
      expect(apiMocks.useLocations).toHaveBeenLastCalledWith({ enabled: false })
    })

    it('flags a position approved below the request after approval', () => {
      setup({ transfer: { status: 'APPROVED' }, lines: [{ ...baseLine, approvedQty: '2.000' }] })
      renderPage()

      expect(within(lineRow()).getByText(detail.partialApproval)).toBeInTheDocument()
    })

    it('shows no partial flag when the full quantity is approved', () => {
      setup({ transfer: { status: 'APPROVED' }, lines: [{ ...baseLine, approvedQty: '5.000' }] })
      renderPage()

      expect(within(lineRow()).queryByText(detail.partialApproval)).not.toBeInTheDocument()
    })

    it('reports a failed action with the generic message', async () => {
      const mutations = setup()
      mutations.approve.mutateAsync.mockRejectedValue('nope')
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.approve }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail.toast.actionFailed))
      expect(toast.success).not.toHaveBeenCalled()
    })

    it('rejects with the typed reason, trimmed', async () => {
      const mutations = setup()
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.reject }))
      expect(screen.getByText(detail.rejectDialog.title)).toBeInTheDocument()
      expect(screen.getByText(detail.rejectDialog.description)).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText(detail.rejectDialog.reason), {
        target: { value: ' Zu teuer ' },
      })
      fireEvent.click(
        within(screen.getByRole('alertdialog')).getByRole('button', { name: actions.reject }),
      )

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.rejected))
      expect(mutations.reject.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        reason: 'Zu teuer',
      })
    })

    it.each(['', '   '])('keeps reject disabled for the blank reason "%s"', (value) => {
      const mutations = setup()
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.reject }))
      fireEvent.change(screen.getByLabelText(detail.rejectDialog.reason), { target: { value } })
      const confirm = within(screen.getByRole('alertdialog')).getByRole('button', {
        name: actions.reject,
      })
      expect(confirm).toBeDisabled()
      fireEvent.click(confirm)

      expect(mutations.reject.mutateAsync).not.toHaveBeenCalled()
    })

    it('fills the reason from a quick pick', async () => {
      const mutations = setup()
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.reject }))
      const dialog = screen.getByRole('alertdialog')
      fireEvent.click(
        within(dialog).getByRole('radio', { name: detail.rejectDialog.quickReasons.outOfStock }),
      )
      expect(screen.getByLabelText(detail.rejectDialog.reason)).toHaveValue(
        detail.rejectDialog.quickReasons.outOfStock,
      )
      fireEvent.click(within(dialog).getByRole('button', { name: actions.reject }))

      await waitFor(() =>
        expect(mutations.reject.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          reason: detail.rejectDialog.quickReasons.outOfStock,
        }),
      )
    })

    it('keeps the request when the reject dialog is dismissed', () => {
      const mutations = setup()
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.reject }))
      fireEvent.click(screen.getByRole('button', { name: actions.keepRequest }))

      expect(mutations.reject.mutateAsync).not.toHaveBeenCalled()
    })

    it('cancels with the typed reason', async () => {
      const mutations = setup()
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.cancelTransferTrigger }))
      expect(screen.getByText(detail.cancelDialog.title)).toBeInTheDocument()
      expect(screen.getByText(detail.cancelDialog.description)).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText(detail.cancelDialog.reasonOptional), {
        target: { value: 'Doppelt angelegt' },
      })
      fireEvent.click(screen.getByRole('button', { name: actions.cancelTransfer }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.cancelled))
      expect(mutations.cancel.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        reason: 'Doppelt angelegt',
      })
    })

    it('cancels without a reason when the field is empty', async () => {
      const mutations = setup()
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.cancelTransferTrigger }))
      fireEvent.click(screen.getByRole('button', { name: actions.cancelTransfer }))

      await waitFor(() => expect(mutations.cancel.mutateAsync).toHaveBeenCalled())
      expect(mutations.cancel.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        reason: undefined,
      })
    })

    it('keeps the transfer when the cancel dialog is dismissed', () => {
      const mutations = setup()
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.cancelTransferTrigger }))
      fireEvent.click(screen.getByRole('button', { name: actions.keepTransfer }))

      expect(mutations.cancel.mutateAsync).not.toHaveBeenCalled()
    })
  })

  describe('ship', () => {
    const approvedLines: TransferLine[] = [
      { ...baseLine, id: 'line-1', sourceLocationId: 'bin-1' },
      { ...baseLine, id: 'line-2', catalogItemId: 'cat-2', approvedQty: '0.000', sourceLocationId: null },
      { ...baseLine, id: 'line-3', catalogItemId: 'cat-3', approvedQty: '2.000', sourceLocationId: null },
    ]
    const catalog = [
      { id: 'cat-1', sku: 'SKU-1', name: 'Eins' },
      { id: 'cat-2', sku: 'SKU-2', name: 'Zwei' },
      { id: 'cat-3', sku: 'SKU-3', name: 'Drei' },
    ]

    it('blocks shipping until every approved line has a source bin', () => {
      setup({ transfer: { status: 'APPROVED' }, lines: approvedLines, catalog, stocks: [] })
      renderPage()

      expect(screen.getByRole('button', { name: actions.ship })).toBeDisabled()
    })

    it('blocks shipping when no line has an approved quantity', () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine, approvedQty: '0.000', sourceLocationId: 'bin-1' }],
      })
      renderPage()

      expect(screen.getByRole('button', { name: actions.ship })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(detail.shipBlockedNothingApproved)
    })

    it('shows the bin selector only for lines with an approved quantity, listing bins with stock only', async () => {
      setup({ transfer: { status: 'APPROVED' }, lines: approvedLines, catalog })
      renderPage()

      expect(within(lineRow('SKU-1')).getByRole('combobox')).toBeInTheDocument()
      expect(within(lineRow('SKU-2')).queryByRole('combobox')).not.toBeInTheDocument()
      await waitFor(() =>
        expect(within(lineRow('SKU-3')).getByRole('combobox')).toHaveTextContent('A-1 — Regal 1 · 8 Stk.'),
      )

      fireEvent.click(within(lineRow('SKU-3')).getByRole('combobox'))
      expect(screen.getByRole('option', { name: 'A-1 — Regal 1 · 8 Stk.' })).toBeInTheDocument()
      expect(screen.getByRole('option', { name: 'A-2 — Regal 2 · 3 Stk.' })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: 'W-1 — Hauptlager' })).not.toBeInTheDocument()
    })

    it('offers only bins that hold the article', () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine }],
        stocks: [stockRow('bin-2', 'A-2', 'Regal 2', 3)],
      })
      renderPage()

      fireEvent.click(within(lineRow()).getByRole('combobox'))
      expect(screen.getByRole('option', { name: 'A-2 — Regal 2 · 3 Stk.' })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: /A-1/ })).not.toBeInTheDocument()
    })

    it('ships approved lines with the chosen and the preset source bins', async () => {
      const mutations = setup({
        transfer: { status: 'APPROVED' },
        lines: approvedLines,
        catalog,
      })
      renderPage()

      pickOption(within(lineRow('SKU-3')).getByRole('combobox'), 'A-2 — Regal 2 · 3 Stk.')
      expect(screen.getByRole('button', { name: actions.ship })).not.toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: actions.ship }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.shipped))
      expect(mutations.ship.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        lines: [
          { id: 'line-1', sourceLocationId: 'bin-1' },
          { id: 'line-3', sourceLocationId: 'bin-2' },
        ],
      })
    })

    it('preselects the only bin with stock so shipping needs no pick', async () => {
      const mutations = setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine }],
        stocks: [stockRow('bin-1', 'A-1', 'Regal 1', 8)],
      })
      renderPage()

      await waitFor(() =>
        expect(screen.getByRole('button', { name: actions.ship })).not.toBeDisabled(),
      )
      fireEvent.click(screen.getByRole('button', { name: actions.ship }))
      await waitFor(() => expect(mutations.ship.mutateAsync).toHaveBeenCalled())
      expect(mutations.ship.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        lines: [{ id: 'line-1', sourceLocationId: 'bin-1' }],
      })
    })

    it('preselects the default bin of the article over a larger bin', async () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine, approvedQty: '3.000' }],
        defaultLocationIds: ['bin-2'],
      })
      renderPage()

      await waitFor(() =>
        expect(within(lineRow()).getByRole('combobox')).toHaveTextContent('A-2 — Regal 2 · 3 Stk.'),
      )
    })

    it('preselects the one bin that covers the quantity over a too small default bin (AUT-3547)', async () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine }],
        defaultLocationIds: ['bin-2'],
      })
      renderPage()

      await waitFor(() =>
        expect(within(lineRow()).getByRole('combobox')).toHaveTextContent('A-1 — Regal 1 · 8 Stk.'),
      )
    })

    it('neither lists nor preselects stock on a location that is not a bin', async () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine }],
        stocks: [
          stockRow('wh-1', 'W-1', 'Hauptlager', 50),
          stockRow('bin-1', 'A-1', 'Regal 1', 8),
        ],
      })
      renderPage()

      await waitFor(() =>
        expect(within(lineRow()).getByRole('combobox')).toHaveTextContent('A-1 — Regal 1 · 8 Stk.'),
      )
      fireEvent.click(within(lineRow()).getByRole('combobox'))
      expect(screen.getAllByRole('option')).toHaveLength(1)
      expect(screen.queryByRole('option', { name: /W-1/ })).not.toBeInTheDocument()
    })

    it('lets the chosen bin override the preset source bin', async () => {
      const mutations = setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine, sourceLocationId: 'bin-1' }],
      })
      renderPage()

      pickOption(within(lineRow()).getByRole('combobox'), 'A-2 — Regal 2 · 3 Stk.')
      fireEvent.click(screen.getByRole('button', { name: actions.ship }))

      await waitFor(() => expect(mutations.ship.mutateAsync).toHaveBeenCalled())
      expect(mutations.ship.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        lines: [{ id: 'line-1', sourceLocationId: 'bin-2' }],
      })
    })

    it('hides the bin selector while another site is active', () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: approvedLines,
        catalog,
        activeSiteId: TO_SITE,
      })
      renderPage()

      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    })
  })

  describe('receive and return', () => {
    const shippedLines: TransferLine[] = [
      {
        ...baseLine,
        id: 'line-1',
        shippedQty: '4.000',
        receivedQty: '1.000',
        returnedQty: '0.000',
        missingQty: '0',
        lostQty: '0',
        sourceLocationId: 'bin-1',
        destLocationId: 'bin-2',
      },
      {
        ...baseLine,
        id: 'line-2',
        catalogItemId: 'cat-2',
        shippedQty: '2.000',
        receivedQty: '2.000',
        returnedQty: '0.000',
        missingQty: '0',
        lostQty: '0',
        destLocationId: null,
      },
      {
        ...baseLine,
        id: 'line-3',
        catalogItemId: 'cat-3',
        shippedQty: '3.000',
        receivedQty: '0.000',
        returnedQty: '0.000',
        missingQty: '0',
        lostQty: '0',
        destLocationId: null,
      },
    ]
    const catalog = [
      { id: 'cat-1', sku: 'SKU-1', name: 'Eins' },
      { id: 'cat-2', sku: 'SKU-2', name: 'Zwei' },
      { id: 'cat-3', sku: 'SKU-3', name: 'Drei' },
    ]
    const shipped = { transfer: { status: 'SHIPPED' as const }, activeSiteId: TO_SITE, lines: shippedLines, catalog }

    it('shows quantity inputs only for lines with outstanding quantity', () => {
      setup(shipped)
      renderPage()

      expect(within(lineRow('SKU-1')).getByPlaceholderText(detail.receiveQtyPlaceholder)).toBeInTheDocument()
      expect(within(lineRow('SKU-1')).getByPlaceholderText(detail.returnQtyPlaceholder)).toBeInTheDocument()
      expect(within(lineRow('SKU-2')).queryByPlaceholderText(detail.receiveQtyPlaceholder)).not.toBeInTheDocument()
      expect(within(lineRow('SKU-2')).queryByPlaceholderText(detail.returnQtyPlaceholder)).not.toBeInTheDocument()
      expect(within(lineRow('SKU-3')).getByPlaceholderText(detail.receiveQtyPlaceholder)).toBeInTheDocument()
    })

    it('counts returned quantity as no longer outstanding', () => {
      setup({
        ...shipped,
        lines: [{ ...shippedLines[0], receivedQty: '1.000', returnedQty: '3.000' }],
      })
      renderPage()

      expect(screen.queryByPlaceholderText(detail.receiveQtyPlaceholder)).not.toBeInTheDocument()
      expect(screen.queryByPlaceholderText(detail.returnQtyPlaceholder)).not.toBeInTheDocument()
    })

    it('shows the return input but no receive controls while another site is active', () => {
      setup({ ...shipped, activeSiteId: 'site-other' })
      renderPage()

      expect(screen.queryByPlaceholderText(detail.receiveQtyPlaceholder)).not.toBeInTheDocument()
      expect(screen.getAllByPlaceholderText(detail.returnQtyPlaceholder)).toHaveLength(2)
    })

    it('lists only bins as destination options', () => {
      setup(shipped)
      renderPage()

      fireEvent.click(within(lineRow('SKU-3')).getByRole('combobox'))
      expect(screen.getByRole('option', { name: 'A-1 — Regal 1' })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: 'W-1 — Hauptlager' })).not.toBeInTheDocument()
    })

    it('AUT-1283: pre-fills the open quantity and shows no bin for an article without default bin', () => {
      setup(shipped)
      renderPage()

      expect(within(lineRow('SKU-1')).getByPlaceholderText(detail.receiveQtyPlaceholder)).toHaveValue('3')
      expect(within(lineRow('SKU-3')).getByPlaceholderText(detail.receiveQtyPlaceholder)).toHaveValue('3')
      expect(within(lineRow('SKU-3')).getByRole('combobox')).toHaveTextContent(detail.destinationBin)
    })

    it('AUT-1283: flags the missing bin at the field instead of only a toast', () => {
      const mutations = setup(shipped)
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.receiveStock }))

      expect(toast.error).toHaveBeenCalledWith(detail.toast.enterReceiveQty)
      expect(mutations.receive.mutateAsync).not.toHaveBeenCalled()
      const row = lineRow('SKU-3')
      expect(within(row).getByRole('combobox')).toHaveAttribute('aria-invalid', 'true')
      expect(within(row).getByRole('alert')).toHaveTextContent(detail.destinationBinRequired)
      expect(within(lineRow('SKU-1')).queryByRole('alert')).not.toBeInTheDocument()

      pickOption(within(row).getByRole('combobox'), 'A-1 — Regal 1')
      expect(within(row).queryByRole('alert')).not.toBeInTheDocument()
    })

    it('AUT-1283: flags the missing quantity when everything was cleared', () => {
      const mutations = setup(shipped)
      renderPage()

      fireEvent.change(within(lineRow('SKU-1')).getByPlaceholderText(detail.receiveQtyPlaceholder), {
        target: { value: '' },
      })
      fireEvent.change(within(lineRow('SKU-3')).getByPlaceholderText(detail.receiveQtyPlaceholder), {
        target: { value: '' },
      })
      fireEvent.click(screen.getByRole('button', { name: actions.receiveStock }))

      expect(mutations.receive.mutateAsync).not.toHaveBeenCalled()
      expect(within(lineRow('SKU-1')).getByRole('alert')).toHaveTextContent(detail.receiveQtyRequired)
      expect(within(lineRow('SKU-3')).getAllByRole('alert')).toHaveLength(2)
    })

    it.each([
      ['CANCELLED', 'ist storniert'],
      ['INVOICED', 'ist verrechnet'],
    ] as const)('AUT-3546: WHEN the order is %s THEN the receive says nothing was reserved', async (skipped, text) => {
      const mutations = setup({ ...shipped, defaultLocationIds: ['bin-1'] })
      mutations.receive.mutateAsync.mockResolvedValue({
        jobReservation: { workshopOrderId: 'order-1', workshopOrderNumber: 'WO-1001', reservedQty: '0', skipped },
      })
      renderPage()
      await waitFor(() =>
        expect(within(lineRow('SKU-3')).getByRole('combobox')).toHaveTextContent('A-1 — Regal 1'),
      )

      fireEvent.click(screen.getByRole('button', { name: actions.receiveStock }))

      await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(`Nichts reserviert: Auftrag WO-1001 ${text}.`))
    })

    it('AUT-1283: receives everything with one click using open quantities and default bins', async () => {
      const mutations = setup({ ...shipped, defaultLocationIds: ['bin-1'] })
      renderPage()

      await waitFor(() =>
        expect(within(lineRow('SKU-3')).getByRole('combobox')).toHaveTextContent('A-1 — Regal 1'),
      )
      fireEvent.click(screen.getByRole('button', { name: actions.receiveStock }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.received))
      expect(mutations.receive.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        idempotencyKey: 'idem-key-1',
        lines: [
          { id: 'line-1', receiveQty: 3, destLocationId: 'bin-2' },
          { id: 'line-3', receiveQty: 3, destLocationId: 'bin-1' },
        ],
      })
    })

    it('receives lines with quantity, using the line bin or the chosen bin', async () => {
      const mutations = setup({ ...shipped, lines: shipped.lines.map((line) => ({ ...line, unit: 'l' })) })
      renderPage()

      fireEvent.change(within(lineRow('SKU-1')).getByPlaceholderText(detail.receiveQtyPlaceholder), {
        target: { value: '3' },
      })
      fireEvent.change(within(lineRow('SKU-3')).getByPlaceholderText(detail.receiveQtyPlaceholder), {
        target: { value: '1.5' },
      })
      pickOption(within(lineRow('SKU-3')).getByRole('combobox'), 'A-1 — Regal 1')
      fireEvent.click(screen.getByRole('button', { name: actions.receiveStock }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.received))
      expect(apiMocks.generateId).toHaveBeenCalled()
      expect(mutations.receive.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        idempotencyKey: 'idem-key-1',
        lines: [
          { id: 'line-1', receiveQty: 3, destLocationId: 'bin-2' },
          { id: 'line-3', receiveQty: 1.5, destLocationId: 'bin-1' },
        ],
      })
      // The form is pre-filled again from the (mocked, unchanged) open quantity.
      await waitFor(() => expect(within(lineRow('SKU-1')).getByPlaceholderText(detail.receiveQtyPlaceholder)).toHaveValue('3'))
    })

    it('AUT-1675: fixes the destination bin after the first receive and sends it for the rest', async () => {
      const mutations = setup({ ...shipped, lines: shipped.lines.map((line) => ({ ...line, unit: 'l' })), defaultLocationIds: ['bin-1'] })
      renderPage()

      const row = lineRow('SKU-1')
      expect(within(row).queryByRole('combobox')).not.toBeInTheDocument()
      expect(within(row).getByText(detail.destinationFixed)).toBeInTheDocument()
      expect(within(row).getByRole('button', { name: detail.destinationFixedAria })).toBeInTheDocument()
      expect(within(lineRow('SKU-3')).getByRole('combobox')).toBeInTheDocument()

      fireEvent.change(within(row).getByPlaceholderText(detail.receiveQtyPlaceholder), { target: { value: '0.5' } })
      fireEvent.click(screen.getByRole('button', { name: actions.receiveStock }))

      await waitFor(() =>
        expect(mutations.receive.mutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({
          lines: [
            { id: 'line-1', receiveQty: 0.5, destLocationId: 'bin-2' },
            { id: 'line-3', receiveQty: 3, destLocationId: 'bin-1' },
          ],
        }),
        ),
      )
    })

    // Regression (AUT-964): rapid double click / pending state must not trigger a second receive.
    it('disables receive button while pending and ignores a second receive while in flight', () => {
      const mutations = setup(shipped)
      mutations.receive.isPending = true
      renderPage()

      const button = screen.getByRole('button', { name: actions.receiveStock })
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('aria-busy', 'true')
      fireEvent.click(button)
      expect(mutations.receive.mutateAsync).not.toHaveBeenCalled()
    })

    it('reports a failed receive and keeps the generic message', async () => {
      const mutations = setup({ ...shipped, defaultLocationIds: ['bin-1'] })
      mutations.receive.mutateAsync.mockRejectedValue('nope')
      renderPage()

      fireEvent.change(within(lineRow('SKU-1')).getByPlaceholderText(detail.receiveQtyPlaceholder), {
        target: { value: '1' },
      })
      fireEvent.click(screen.getByRole('button', { name: actions.receiveStock }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(detail.toast.actionFailed))
    })

    it('marks the position the server names when a receive fails', async () => {
      const mutations = setup({ ...shipped, defaultLocationIds: ['bin-1'] })
      mutations.receive.mutateAsync.mockRejectedValue({
        response: {
          status: 422,
          data: {
            code: 'STOCK_TRANSFER_RECEIVE_EXCEEDS_OUTSTANDING',
            lineId: shipped.lines[0].id,
            sku: 'SKU-1',
            outstanding: '3',
          },
        },
      })
      renderPage()

      fireEvent.change(within(lineRow('SKU-1')).getByPlaceholderText(detail.receiveQtyPlaceholder), {
        target: { value: '9' },
      })
      fireEvent.click(screen.getByRole('button', { name: actions.receiveStock }))

      await waitFor(() => expect(within(lineRow('SKU-1')).getByRole('alert')).toBeInTheDocument())
      expect(within(lineRow('SKU-1')).getByRole('alert')).toHaveTextContent('SKU-1')
    })

    it('rejects returning without a quantity', () => {
      const mutations = setup(shipped)
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.returnUnreceived }))

      expect(toast.error).toHaveBeenCalledWith(detail.toast.enterReturnQty)
      expect(mutations.return.mutateAsync).not.toHaveBeenCalled()
    })

    it('returns lines with a quantity only after a summary and a reason (AUT-1677)', async () => {
      const mutations = setup(shipped)
      renderPage()

      fireEvent.change(within(lineRow('SKU-1')).getByPlaceholderText(detail.returnQtyPlaceholder), {
        target: { value: '2' },
      })
      fireEvent.change(within(lineRow('SKU-3')).getByPlaceholderText(detail.returnQtyPlaceholder), {
        target: { value: '0' },
      })
      fireEvent.click(screen.getByRole('button', { name: actions.returnUnreceived }))

      // Nothing is booked yet: the dialog asks first, shows the summary and blocks confirming without a reason.
      expect(mutations.return.mutateAsync).not.toHaveBeenCalled()
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByText(detail.returnDialog.title)).toBeInTheDocument()
      expect(within(dialog).getByTestId('return-summary')).toHaveTextContent('SKU-1')
      const confirm = within(dialog).getByRole('button', { name: detail.returnDialog.confirm })
      expect(confirm).toBeDisabled()
      fireEvent.click(confirm)
      expect(mutations.return.mutateAsync).not.toHaveBeenCalled()

      fireEvent.click(within(dialog).getByLabelText(detail.returnReasons.TRANSPORT_DAMAGE))
      expect(confirm).toBeEnabled()
      fireEvent.click(confirm)

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.returned))
      expect(mutations.return.mutateAsync).toHaveBeenCalledWith({
        expectedVersion: 7,
        idempotencyKey: 'idem-key-1',
        reason: 'TRANSPORT_DAMAGE',
        lines: [{ id: 'line-1', returnQty: 2 }],
      })
    })

    it('keeps the stored reason for a further partial return (AUT-1677)', async () => {
      setup({ ...shipped, transfer: { status: 'SHIPPED' as const, returnReason: 'NOT_ARRIVED' as const } })
      renderPage()

      fireEvent.change(within(lineRow('SKU-1')).getByPlaceholderText(detail.returnQtyPlaceholder), {
        target: { value: '1' },
      })
      fireEvent.click(screen.getByRole('button', { name: actions.returnUnreceived }))
      const dialog = await screen.findByRole('alertdialog')

      expect(within(dialog).getByLabelText(detail.returnReasons.NOT_ARRIVED)).toBeChecked()
      expect(within(dialog).getByLabelText(detail.returnReasons.TRANSPORT_DAMAGE)).toBeDisabled()
      expect(within(dialog).getByRole('button', { name: detail.returnDialog.confirmNotArrived })).toBeEnabled()
    })

    it('cancelling the return dialog books nothing (AUT-1677)', async () => {
      const mutations = setup(shipped)
      renderPage()

      fireEvent.change(within(lineRow('SKU-1')).getByPlaceholderText(detail.returnQtyPlaceholder), {
        target: { value: '2' },
      })
      fireEvent.click(screen.getByRole('button', { name: actions.returnUnreceived }))
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(mutations.return.mutateAsync).not.toHaveBeenCalled()
    })
  })

  describe('not arrived clarification (AUT-3542)', () => {
    const clarification = detail.clarification
    const open = {
      transfer: { status: 'SHIPPED' as const, returnReason: 'NOT_ARRIVED' as const },
      lines: [{ ...baseLine, shippedQty: '2.000', missingQty: '2' }],
    }

    it('reports goods as not arrived after saying that nothing is booked back', async () => {
      const mutations = setup({ transfer: { status: 'SHIPPED' }, lines: [{ ...baseLine, shippedQty: '2.000' }] })
      renderPage()

      fireEvent.change(within(lineRow()).getByPlaceholderText(detail.returnQtyPlaceholder), { target: { value: '2' } })
      fireEvent.click(screen.getByRole('button', { name: actions.returnUnreceived }))
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByLabelText(detail.returnReasons.NOT_ARRIVED))
      expect(dialog).toHaveAccessibleDescription(detail.returnDialog.effectNotArrived)
      fireEvent.click(within(dialog).getByRole('button', { name: detail.returnDialog.confirmNotArrived }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(detail.toast.reportedMissing))
      expect(mutations.return.mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'NOT_ARRIVED', lines: [{ id: 'line-1', returnQty: 2 }] }),
      )
    })

    it('names the written-off loss and its reason in the history', async () => {
      setup({})
      apiMocks.useStockTransferHistory.mockReturnValue({
        data: [
          { id: 'lost-0', kind: 'LOST', occurredAt: '2026-12-01T08:00:00.000Z', actorName: 'Ben Maier', reason: 'Paket fehlt', lines: [] },
        ],
        isLoading: false,
        error: null,
      })
      renderPage()

      const lost = await screen.findByTestId('transfer-history-LOST')
      expect(lost).toHaveTextContent(detail.history.steps.LOST)
      expect(lost).toHaveTextContent('Paket fehlt')
    })

    it('keeps the card and names the part when the server refuses the write-off', async () => {
      const mutations = setup(open)
      mutations.writeOff.mutateAsync.mockRejectedValue({
        response: { status: 422, data: { code: 'STOCK_TRANSFER_LOSS_VALUE_MISSING', lineId: 'line-1', sku: 'BRK-001' } },
      })
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.writeOffLoss }))
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.change(within(dialog).getByLabelText(clarification.note), { target: { value: 'Verlust' } })
      fireEvent.click(within(dialog).getByRole('button', { name: actions.writeOffLoss }))

      await waitFor(() => expect(within(lineRow()).getByRole('alert')).toHaveTextContent('BRK-001'))
      expect(screen.getByTestId('transfer-clarification')).toBeInTheDocument()
    })

    it('books a found quantity back after the confirmation', async () => {
      const mutations = setup(open)
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.foundMissing }))
      const dialog = await screen.findByRole('alertdialog')
      fireEvent.click(within(dialog).getByRole('button', { name: clarification.confirmFound }))

      await waitFor(() =>
        expect(mutations.found.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          idempotencyKey: 'idem-key-1',
          lines: [{ id: 'line-1', qty: 2 }],
        }),
      )
      expect(mutations.writeOff.mutateAsync).not.toHaveBeenCalled()
    })

    it('writes a loss off only with a reason and a quantity in range', async () => {
      const mutations = setup(open)
      renderPage()

      fireEvent.click(screen.getByRole('button', { name: actions.writeOffLoss }))
      const dialog = await screen.findByRole('alertdialog')
      const confirm = within(dialog).getByRole('button', { name: actions.writeOffLoss })
      expect(confirm).toBeDisabled()
      expect(confirm).toHaveAccessibleDescription(clarification.blocker.noteMissing)

      fireEvent.change(within(dialog).getByLabelText(clarification.note), { target: { value: ' Paket fehlt ' } })
      const qty = within(dialog).getByRole('spinbutton')
      fireEvent.change(qty, { target: { value: '3' } })
      expect(confirm).toHaveAccessibleDescription(clarification.blocker.qtyRange)
      fireEvent.change(qty, { target: { value: '0' } })
      expect(confirm).toHaveAccessibleDescription(clarification.blocker.qtyMissing)
      fireEvent.change(qty, { target: { value: '1' } })
      fireEvent.click(confirm)

      await waitFor(() =>
        expect(mutations.writeOff.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          idempotencyKey: 'idem-key-1',
          lines: [{ id: 'line-1', qty: 1 }],
          note: 'Paket fehlt',
        }),
      )
    })

    it('offers found but no write-off without the stock correction permission', () => {
      setup({ ...open, role: 'SALES' })
      renderPage()

      expect(screen.getByRole('button', { name: actions.foundMissing })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.writeOffLoss })).not.toBeInTheDocument()
    })

    it('shows the destination site that it waits for the source site', () => {
      setup({ ...open, memberSiteIds: [TO_SITE], activeSiteId: TO_SITE })
      renderPage()

      expect(screen.getByTestId('transfer-clarification')).toHaveTextContent('Werkstatt Nord')
      expect(screen.queryByRole('button', { name: actions.foundMissing })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: actions.writeOffLoss })).not.toBeInTheDocument()
    })

    it('shows no clarification card while nothing is missing', () => {
      setup({ transfer: { status: 'SHIPPED' }, lines: [{ ...baseLine, shippedQty: '2.000' }] })
      renderPage()

      expect(screen.queryByTestId('transfer-clarification')).not.toBeInTheDocument()
    })
  })

  it('shows the stored return reason in the detail (AUT-1677)', () => {
    setup({ transfer: { status: 'COMPLETED', returnReason: 'WRONG_DELIVERY' } })
    renderPage()

    expect(screen.getByText(detail.returnReasonLabel)).toBeInTheDocument()
    expect(screen.getByText(detail.returnReasons.WRONG_DELIVERY)).toBeInTheDocument()
  })

  describe('phone list mode', () => {
    const summary = detail.summary

    beforeEach(() => setViewportWidth(390))

    it('AUT-909: shows the approved quantity and puts the ship selector outside the compact slots', () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine, approvedQty: '4.000', sourceLocationId: 'bin-1' }],
      })
      renderPage()

      const row = screen.getByRole('listitem')
      expect(
        within(row).getByText(summary.approved.replace('{{qty}}', formatNumber(4))),
      ).toBeInTheDocument()

      const trigger = within(row).getByRole('combobox')
      expect(trigger.closest('.truncate, .shrink-0')).toBeNull()
      expect(trigger).toHaveClass('h-11')
    })

    it('AUT-909: shows the outstanding quantity and puts the receive and return controls outside the compact slots', () => {
      setup({
        transfer: { status: 'SHIPPED' },
        activeSiteId: TO_SITE,
        lines: [
          { ...baseLine, shippedQty: '4.000', receivedQty: '1.000', destLocationId: null },
        ],
      })
      renderPage()

      const row = screen.getByRole('listitem')
      expect(
        within(row).getByText(
          summary.shippedOutstanding
            .replace('{{shipped}}', formatNumber(4))
            .replace('{{outstanding}}', formatNumber(3)),
        ),
      ).toBeInTheDocument()

      const controls = [
        within(row).getByRole('combobox'),
        ...within(row).getAllByRole('textbox'),
      ]
      expect(controls).toHaveLength(3)
      for (const control of controls) {
        expect(control.closest('.truncate, .shrink-0')).toBeNull()
        expect(control).toHaveClass('h-11')
      }
    })
  })

  describe('German quantities (AUT-3541)', () => {
    const bulk: TransferLine = { ...baseLine, requestedQty: '1500.000', approvedQty: '1500.000' }
    const shipped = { ...bulk, shippedQty: '1500.000', destLocationId: 'bin-1' }
    const approveInput = () => screen.getByLabelText(/Freigeben: BRK-001/)

    it('WHEN a litre part has decimals THEN the default shows a comma and 1,125 is not read as 1125', async () => {
      const mutations = setup({ lines: [{ ...bulk, unit: 'l', requestedQty: '1.125' }] })
      renderPage()

      expect(approveInput()).toHaveValue('1,125')
      fireEvent.click(screen.getByRole('button', { name: actions.approve }))

      await waitFor(() =>
        expect(mutations.approve.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          lines: [{ id: 'line-1', approvedQty: 1.125 }],
        }),
      )
    })

    it('WHEN a bin split holds "2,5" pieces THEN the field says why and nothing is shipped', async () => {
      const mutations = setup({ transfer: { status: 'APPROVED' }, lines: [{ ...baseLine, approvedQty: '10.000' }] })
      renderPage()

      const split = await screen.findByTestId('ship-split')
      const quantity = (number: number) =>
        within(split).getByLabelText(detail.split.qtyLabel.replace('{{number}}', String(number)))
      fireEvent.change(quantity(1), { target: { value: '7,5' } })
      fireEvent.change(quantity(2), { target: { value: '2,5' } })
      fireEvent.click(screen.getByRole('button', { name: actions.ship }))

      expect(within(split).getAllByText(deInventory.quantityField.notWhole)).toHaveLength(2)
      expect(toast.error).toHaveBeenCalledWith(detail.toast.qtyInvalid)
      expect(mutations.ship.mutateAsync).not.toHaveBeenCalled()
    })

    it('WHEN another language file finishes loading while a quantity is typed THEN the field keeps the focus (AUT-4957)', async () => {
      setup({ transfer: { status: 'APPROVED' }, lines: [{ ...baseLine, approvedQty: '10.000' }] })
      renderPage()
      const split = await screen.findByTestId('ship-split')
      const quantity = within(split).getByLabelText(detail.split.qtyLabel.replace('{{number}}', '1'))
      quantity.focus()

      act(() => void i18n.addResourceBundle('de', 'loadedLater', {}))

      expect(screen.getByTestId('ship-split')).toBe(split)
      expect(quantity).toHaveFocus()
    })

    it.each([
      ['receive', detail.receiveQtyPlaceholder, actions.receiveStock],
      ['return', detail.returnQtyPlaceholder, actions.returnUnreceived],
    ] as const)('WHEN %s holds "2,5" pieces THEN the field says why and nothing is sent', (kind, placeholder, button) => {
      const mutations = setup({ transfer: { status: 'SHIPPED' }, activeSiteId: TO_SITE, lines: [shipped] })
      renderPage()

      fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value: '2,5' } })
      fireEvent.click(screen.getByRole('button', { name: button }))

      expect(screen.getByRole('alert')).toHaveTextContent(deInventory.quantityField.notWhole)
      expect(toast.error).toHaveBeenCalledWith(detail.toast.qtyInvalid)
      expect(mutations[kind].mutateAsync).not.toHaveBeenCalled()
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })
  })

  describe('action registry and Cmd+K parity (AUT-706)', () => {
    function PaletteProbe() {
      const items = useCurrentRecordActions({ entity: 'stock_transfer', id: 'transfer-1' })
      return (
        <div data-testid="palette-probe">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              data-palette-id={item.id}
              disabled={item.disabled}
              onClick={item.onSelect}
            >
              {item.label}
            </button>
          ))}
        </div>
      )
    }

    function renderWithPalette() {
      return render(
        <MemoryRouter initialEntries={['/stock-transfers/transfer-1']}>
          <Routes>
            <Route path="/stock-transfers/:id" element={<><StockTransferDetail /><PaletteProbe /></>} />
          </Routes>
        </MemoryRouter>,
      )
    }

    it('publishes every header action to Cmd+K with matching data-action-id on APPROVED transfer', async () => {
      setup({ transfer: { status: 'APPROVED' }, stocks: [] })
      const { container } = renderWithPalette()

      await waitFor(() => {
        const paletteIds = Array.from(
          screen.getByTestId('palette-probe').querySelectorAll('button'),
        ).map((b) => b.getAttribute('data-palette-id'))
        expect([...paletteIds].sort()).toEqual(['stockTransfer.cancel', 'stockTransfer.printPackingSlip', 'stockTransfer.ship'])
      })
      const shipButton = container.querySelector('[data-action-id="stockTransfer.ship"]')
      const paletteShip = screen.getByTestId('palette-probe').querySelector('[data-palette-id="stockTransfer.ship"]')
      expect(container.querySelector('[data-action-id="stockTransfer.cancel"]')).toBeInTheDocument()
      expect(shipButton).toBeDisabled()
      expect(paletteShip).toBeDisabled()
    })

    it('disables approve in the header and in Cmd+K while the request is in flight', async () => {
      const mutations = setup({ transfer: { status: 'REQUESTED' } })
      mutations.approve.isPending = true
      const { container } = renderWithPalette()

      const header = container.querySelector('[data-action-id="stockTransfer.approve"]')
      expect(header).toBeDisabled()
      const paletteApprove = await waitFor(() => {
        const button = screen.getByTestId('palette-probe').querySelector('[data-palette-id="stockTransfer.approve"]')
        expect(button).toBeDisabled()
        return button!
      })
      fireEvent.click(header!)
      fireEvent.click(paletteApprove)
      expect(mutations.approve.mutateAsync).not.toHaveBeenCalled()
    })

    it('disables receive and return in Cmd+K while those requests are in flight', async () => {
      const mutations = setup({ transfer: { status: 'SHIPPED' }, activeSiteId: TO_SITE })
      mutations.receive.isPending = true
      mutations.return.isPending = true
      const { container } = renderWithPalette()

      await waitFor(() => {
        const palette = screen.getByTestId('palette-probe')
        expect(palette.querySelector('[data-palette-id="stockTransfer.receive"]')).toBeDisabled()
        expect(palette.querySelector('[data-palette-id="stockTransfer.return"]')).toBeDisabled()
      })
      fireEvent.click(container.querySelector('[data-action-id="stockTransfer.return"]')!)
      expect(mutations.return.mutateAsync).not.toHaveBeenCalled()
    })

    it('enables ship in the header and in Cmd+K once every line has a source bin', async () => {
      setup({
        transfer: { status: 'APPROVED' },
        lines: [{ ...baseLine, sourceLocationId: 'bin-1' }],
      })
      const { container } = renderWithPalette()

      await waitFor(() => {
        expect(screen.getByTestId('palette-probe').querySelector('[data-palette-id="stockTransfer.ship"]')).toBeEnabled()
      })
      expect(container.querySelector('[data-action-id="stockTransfer.ship"]')).toBeEnabled()
    })

    it('opens the same cancel reason dialog when triggered from Cmd+K', async () => {
      setup({ transfer: { status: 'REQUESTED' } })
      renderWithPalette()

      const paletteCancel = await waitFor(() => {
        const btn = screen.getByTestId('palette-probe').querySelector('[data-palette-id="stockTransfer.cancel"]')
        expect(btn).not.toBeNull()
        return btn!
      })
      fireEvent.click(paletteCancel)
      expect(screen.getByRole('alertdialog')).toHaveTextContent(detail.cancelDialog.title)
    })

    it('omits approve and reject from both page and Cmd+K when role is SALES', async () => {
      setup({ transfer: { status: 'REQUESTED', requestedByMe: true }, role: 'SALES' })
      const { container } = renderWithPalette()

      await waitFor(() => {
        const paletteIds = Array.from(
          screen.getByTestId('palette-probe').querySelectorAll('button'),
        ).map((b) => b.getAttribute('data-palette-id'))
        expect(paletteIds).toEqual(['stockTransfer.cancel', 'stockTransfer.edit'])
      })
      expect(container.querySelector('[data-action-id="stockTransfer.approve"]')).not.toBeInTheDocument()
      expect(container.querySelector('[data-action-id="stockTransfer.reject"]')).not.toBeInTheDocument()
    })
  })

  describe('ship part of the approval (AUT-3553)', () => {
    const approved = { status: 'APPROVED' as const }
    const lines = [{ ...baseLine, approvedQty: '5.000', sourceLocationId: 'bin-1' }]
    const qtyLabel = detail.ship.qtyLabel.replace('{{part}}', 'BRK-001')
    const shipButton = () => screen.getByRole('button', { name: actions.ship })

    it('WHEN 3 of 5 are entered THEN the request ships 3 and the rest follows later', async () => {
      const mutations = setup({ transfer: approved, lines })
      renderPage()

      expect(screen.getByLabelText(qtyLabel)).toHaveValue('5')
      fireEvent.change(screen.getByLabelText(qtyLabel), { target: { value: '3' } })
      fireEvent.click(shipButton())

      await waitFor(() =>
        expect(mutations.ship.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          lines: [{ id: 'line-1', sourceLocationId: 'bin-1', quantity: 3, remainder: 'LATER' }],
        }),
      )
    })

    it('WHEN the rest is set to Entfällt THEN the request drops it', async () => {
      const mutations = setup({ transfer: approved, lines })
      renderPage()

      fireEvent.change(screen.getByLabelText(qtyLabel), { target: { value: '3' } })
      fireEvent.click(screen.getByRole('radio', { name: detail.ship.drop }))
      fireEvent.click(shipButton())

      await waitFor(() =>
        expect(mutations.ship.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          lines: [{ id: 'line-1', sourceLocationId: 'bin-1', quantity: 3, remainder: 'DROP' }],
        }),
      )
    })

    it('WHEN one of two positions ships nothing THEN it is sent with quantity 0 and without a bin', async () => {
      const mutations = setup({
        transfer: approved,
        lines: [...lines, { ...lines[0], id: 'line-2', catalogItemId: 'cat-2' }],
      })
      renderPage()

      fireEvent.change(screen.getAllByLabelText(/^Versandmenge/)[1], { target: { value: '0' } })
      fireEvent.click(shipButton())

      await waitFor(() =>
        expect(mutations.ship.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          lines: [
            { id: 'line-1', sourceLocationId: 'bin-1' },
            { id: 'line-2', quantity: 0, remainder: 'LATER' },
          ],
        }),
      )
    })

    it('WHEN the quantity is above the approval or zero THEN ship is disabled with a reason', () => {
      setup({ transfer: approved, lines })
      renderPage()

      fireEvent.change(screen.getByLabelText(qtyLabel), { target: { value: '6' } })
      expect(shipButton()).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(detail.ship.blockedQty)

      fireEvent.change(screen.getByLabelText(qtyLabel), { target: { value: '0' } })
      expect(shipButton()).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(detail.ship.blockedNothing)
    })
  })

  describe('edit a request (AUT-3553)', () => {
    const edit = deInventory.stockTransfers.edit
    const own = { status: 'REQUESTED' as const, requestedByMe: true, note: 'alt' }
    const editButton = () => screen.queryByRole('button', { name: actions.editTransfer })
    const qtyInput = () => within(screen.getByRole('dialog')).getByDisplayValue('5')

    it('WHEN the viewer did not request it or it is approved THEN there is no edit button', () => {
      setup({ transfer: { status: 'REQUESTED', requestedByMe: false } })
      renderPage()
      expect(editButton()).not.toBeInTheDocument()

      cleanup()
      setup({ transfer: { status: 'APPROVED', requestedByMe: true } })
      renderPage()
      expect(editButton()).not.toBeInTheDocument()
    })

    it('WHEN the requester changes the quantity and clears the note THEN the whole request is saved', async () => {
      const mutations = setup({ transfer: own })
      renderPage()

      fireEvent.click(editButton()!)
      fireEvent.change(qtyInput(), { target: { value: '4' } })
      fireEvent.change(screen.getByDisplayValue('alt'), { target: { value: '' } })
      fireEvent.click(screen.getByRole('button', { name: edit.save }))

      await waitFor(() =>
        expect(mutations.update.mutateAsync).toHaveBeenCalledWith({
          expectedVersion: 7,
          lines: [{ catalogItemId: 'cat-1', requestedQty: 4 }],
          note: null,
          neededBy: null,
          workshopOrderId: null,
        }),
      )
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    })

    it('WHEN the request was approved meanwhile THEN the dialog stays and says why', async () => {
      const mutations = setup({ transfer: own })
      const refused = new Response(JSON.stringify({ code: 'STOCK_TRANSFER_NOT_EDITABLE', message: 'x' }), { status: 409 })
      mutations.update.mutateAsync.mockRejectedValue(await throwHttpError(refused).catch((error: unknown) => error))
      renderPage()

      fireEvent.click(editButton()!)
      fireEvent.click(screen.getByRole('button', { name: edit.save }))

      expect(await screen.findByRole('alert')).toHaveTextContent(deErrors.codes.STOCK_TRANSFER_NOT_EDITABLE)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('WHEN every position is removed THEN save is disabled with a reason', () => {
      setup({ transfer: own })
      renderPage()

      fireEvent.click(editButton()!)
      fireEvent.click(screen.getByRole('button', { name: edit.removeAria.replace('{{sku}}', 'BRK-001') }))

      expect(screen.getByRole('button', { name: edit.save })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(edit.noLines)
    })
  })

  describe('history of edits and partial shipments (AUT-3553)', () => {
    it('WHEN the request was changed and the rest follows THEN the history shows old and new quantity and the link', async () => {
      setup({})
      const line = { sku: 'BRK-001', name: 'Bremsbelag', binCode: null }
      apiMocks.useStockTransferHistory.mockReturnValue({
        data: [
          { id: 'changed-0', kind: 'CHANGED', occurredAt: null, actorName: 'Ben Maier', reason: null, changedFields: ['note', 'neededBy'], lines: [{ ...line, quantity: '4', previousQuantity: '5' }] },
          { id: 'remainder_later-1', kind: 'REMAINDER_LATER', occurredAt: null, actorName: 'Ben Maier', reason: null, relatedTransfer: { id: 'transfer-2', number: 'TR-2026-0002' }, lines: [{ ...line, quantity: '2' }] },
        ],
        isLoading: false,
        error: null,
      })
      renderPage()

      const changed = await screen.findByTestId('transfer-history-CHANGED')
      expect(changed).toHaveTextContent(detail.history.steps.CHANGED)
      expect(changed).toHaveTextContent('5 → 4')
      expect(changed).toHaveTextContent(`${detail.history.fields.note}, ${detail.history.fields.neededBy}`)
      const later = screen.getByTestId('transfer-history-REMAINDER_LATER')
      expect(within(later).getByRole('link', { name: 'TR-2026-0002' })).toHaveAttribute('href', '/stock-transfers/transfer-2')
    })
  })
})
