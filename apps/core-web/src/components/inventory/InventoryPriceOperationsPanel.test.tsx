import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as priceOpsApi from '@/api/inventory-price-operations'
import type { InventoryPriceOperationDto } from '@/api/inventory-price-operations'
import deInventory from '../../../../../locales/de/inventory.json'
import { InventoryPriceOperationsPanel } from './InventoryPriceOperationsPanel'

vi.mock('@/api/inventory-price-operations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/inventory-price-operations')>()),
  useInventoryPriceOperationsDiscovery: vi.fn(),
  useFenceInventoryPriceOperation: vi.fn(),
}))

function makeOp(key: string, sku: string, state: InventoryPriceOperationDto['state'] = 'APPLIED'): InventoryPriceOperationDto {
  return {
    key,
    itemId: `item-${key}`,
    sku,
    partName: `Part ${sku}`,
    brand: 'Mahle',
    partNumber: `PN-${sku}`,
    state,
    kind: 'RETAIL_PRICE',
    expectedRevision: 1,
    retail_price: '12.00',
    basis_retail_price: '10.00',
    acceptedAt: '2026-10-01T10:00:00.000Z',
    finalAt: state === 'ACCEPTED' ? null : '2026-10-01T10:00:05.000Z',
    errorCode: null,
  }
}

describe('InventoryPriceOperationsPanel (AUT-1063)', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    vi.clearAllMocks()
  })

  it('WHEN price changes render THEN mark-as-seen is an icon action, SKU is truncated, and APPLIED uses StatusBadge', () => {
    vi.mocked(priceOpsApi.useInventoryPriceOperationsDiscovery).mockReturnValue({
      data: {
        pages: [
          {
            data: [
              makeOp('op-1', 'VERY-LONG-SUPPLIER-SKU-0001'),
              makeOp('op-2', 'VERY-LONG-SUPPLIER-SKU-0002'),
            ],
            meta: { next_cursor: null },
          },
        ],
      },
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage: vi.fn(),
    } as never)
    vi.mocked(priceOpsApi.useFenceInventoryPriceOperation).mockReturnValue({
      mutateAsync: vi.fn(),
    } as never)

    render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <InventoryPriceOperationsPanel enabled />
        </TooltipProvider>
      </QueryClientProvider>,
    )

    const markSeenButtons = screen.getAllByRole('button', { name: deInventory.bulk.adjustPrice.discovery.markSeen })
    expect(markSeenButtons).toHaveLength(2)
    for (const button of markSeenButtons) {
      expect(button.textContent).toBe('')
    }

    const nameEl = screen.getByText('Part VERY-LONG-SUPPLIER-SKU-0001')
    expect(nameEl).toHaveClass('truncate')
    expect(nameEl).toHaveAttribute('title', 'Part VERY-LONG-SUPPLIER-SKU-0001')
    expect(screen.getAllByText(/^Mahle · PN-VERY-LONG-SUPPLIER-SKU-000\d$/)).toHaveLength(2)

    const appliedBadges = screen.getAllByText(deInventory.bulk.adjustPrice.states.applied)
    expect(appliedBadges[0]).toHaveClass('border-success/30', 'bg-success/10', 'text-success')

    fireEvent.click(markSeenButtons[0])
    expect(screen.queryByText('Part VERY-LONG-SUPPLIER-SKU-0001')).not.toBeInTheDocument()
    expect(screen.getByText('Part VERY-LONG-SUPPLIER-SKU-0002')).toBeInTheDocument()
  })
})

function makeItemOp(
  key: string,
  itemId: string,
  sku: string,
  overrides: Partial<InventoryPriceOperationDto> = {},
): InventoryPriceOperationDto {
  return {
    ...makeOp(key, sku, overrides.state ?? 'APPLIED'),
    itemId,
    ...overrides,
  }
}

function mockDiscovery(ops: InventoryPriceOperationDto[], mutateAsync = vi.fn()) {
  vi.mocked(priceOpsApi.useInventoryPriceOperationsDiscovery).mockReturnValue({
    data: {
      pages: [{ data: ops, meta: { next_cursor: null } }],
    },
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
  } as never)
  vi.mocked(priceOpsApi.useFenceInventoryPriceOperation).mockReturnValue({
    mutateAsync,
  } as never)
}

function renderPanel(onNewPreview?: (item: { id: string; sku: string; name: string }) => void) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <InventoryPriceOperationsPanel enabled onNewPreview={onNewPreview} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

describe('InventoryPriceOperationsPanel grouping (AUT-1092)', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    vi.clearAllMocks()
  })

  it('WHEN seven operations exist for one SKU and two for another THEN the panel shows two rows by default and banner count is 2', () => {
    const ops = [
      ...Array.from({ length: 7 }, (_, i) =>
        makeItemOp(`a-${i}`, 'item-a', 'TECDOC-BOSCH-SKU-A', {
          retail_price: `${12 + i}.00`,
          acceptedAt: `2026-10-01T10:0${7 - i}:00.000Z`,
        }),
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        makeItemOp(`b-${i}`, 'item-b', 'TECDOC-ATE-SKU-B', {
          retail_price: `${20 + i}.00`,
          acceptedAt: `2026-10-01T09:0${2 - i}:00.000Z`,
        }),
      ),
    ]
    mockDiscovery(ops)
    renderPanel()

    expect(screen.getByText('2 Preisänderungen zu prüfen')).toBeInTheDocument()
    expect(screen.getAllByText('Part TECDOC-BOSCH-SKU-A')).toHaveLength(1)
    expect(screen.getAllByText('Part TECDOC-ATE-SKU-B')).toHaveLength(1)
  })

  it('WHEN the user needs an older operation on a grouped SKU THEN expanding shows earlier operations without listing them at top level', () => {
    const ops = [
      makeItemOp('a-1', 'item-a', 'SKU-A', { retail_price: '15.00', basis_retail_price: '10.00' }),
      makeItemOp('a-2', 'item-a', 'SKU-A', { retail_price: '12.00', basis_retail_price: '10.00' }),
      makeItemOp('a-3', 'item-a', 'SKU-A', { retail_price: '11.00', basis_retail_price: '10.00' }),
    ]
    mockDiscovery(ops)
    renderPanel()

    expect(screen.getByText(/15,00/)).toBeInTheDocument()
    expect(screen.queryByText(/12,00/)).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: /Frühere \(2\)/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/12,00/)).toBeInTheDocument()
    expect(screen.getByText(/11,00/)).toBeInTheDocument()
  })

  it('WHEN the user marks a grouped row seen THEN only that item operations are marked seen and the other item remains', () => {
    const ops = [
      makeItemOp('a-1', 'item-a', 'SKU-A'),
      makeItemOp('a-2', 'item-a', 'SKU-A'),
      makeItemOp('b-1', 'item-b', 'SKU-B'),
    ]
    mockDiscovery(ops)
    renderPanel()

    const markSeenButtons = screen.getAllByRole('button', { name: deInventory.bulk.adjustPrice.discovery.markSeen })
    expect(markSeenButtons).toHaveLength(2)
    fireEvent.click(markSeenButtons[0])

    expect(screen.queryByText('Part SKU-A')).not.toBeInTheDocument()
    expect(screen.getByText('Part SKU-B')).toBeInTheDocument()
    expect(screen.getByText('1 Preisänderung zu prüfen')).toBeInTheDocument()
    expect(priceOpsApi.getSeenPriceOperationKeys()).toEqual(new Set(['a-1', 'a-2']))
  })

  it('WHEN an UNRESOLVED operation exists alongside an older ACCEPTED or newer APPLIED operation on the same SKU THEN the UNRESOLVED operation remains actionable', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({
      outcome: 'OPERATION',
      operation: makeItemOp('op-unresolved', 'item-a', 'SKU-A', { state: 'FENCED' }),
    })
    const olderAcceptedAt = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const recentAcceptedAt = new Date(Date.now() - 10 * 1000).toISOString()
    const ops = [
      makeItemOp('op-applied', 'item-a', 'SKU-A', { state: 'APPLIED', acceptedAt: recentAcceptedAt }),
      makeItemOp('op-unresolved', 'item-a', 'SKU-A', { state: 'ACCEPTED', acceptedAt: olderAcceptedAt, finalAt: null }),
      makeItemOp('op-pending', 'item-a', 'SKU-A', { state: 'ACCEPTED', acceptedAt: recentAcceptedAt, finalAt: null }),
    ]
    mockDiscovery(ops, mutateAsync)
    renderPanel()

    expect(screen.getAllByText('Part SKU-A')).toHaveLength(1)
    const fenceBtn = screen.getByRole('button', { name: deInventory.bulk.adjustPrice.markNotApplied })
    expect(fenceBtn).toBeVisible()
    fireEvent.click(fenceBtn)

    expect(mutateAsync).toHaveBeenCalledWith({
      key: 'op-unresolved',
      itemId: 'item-a',
      retail_price: 12,
      expectedRevision: 1,
    })
  })
})

describe('InventoryPriceOperationsPanel phone scroll (AUT-1091)', () => {
  const originalWidth = window.innerWidth

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    vi.clearAllMocks()
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalWidth })
  })

  it('WHEN several price-change rows are expanded at phone width THEN the list is not a nested 128px scroller and mark-seen still removes a row', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 375 })
    const ops = Array.from({ length: 6 }, (_, index) => makeOp(`op-${index}`, `SKU-${index}`))
    mockDiscovery(ops)
    renderPanel()

    const showDetails = screen.queryByRole('button', {
      name: deInventory.bulk.adjustPrice.discovery.showDetails,
    })
    if (showDetails) fireEvent.click(showDetails)

    const list = screen.getByRole('list')
    const scroller = list.parentElement
    expect(scroller?.className ?? '').not.toContain('max-h-32')
    expect(scroller?.className ?? '').not.toContain('overflow-y-auto')
    expect(screen.getAllByRole('listitem')).toHaveLength(6)

    fireEvent.click(screen.getAllByRole('button', { name: deInventory.bulk.adjustPrice.discovery.markSeen })[0])
    expect(screen.queryByText('Part SKU-0')).not.toBeInTheDocument()
    expect(screen.getByText('Part SKU-1')).toBeInTheDocument()
  })
})


describe('InventoryPriceOperationsPanel part naming (AUT-2452)', () => {
  const TECHNICAL_KEY = 'TECDOC-BOSCH-TDQA1120R1FIL-ea14af88'

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    vi.clearAllMocks()
  })

  it('WHEN a part cannot be resolved THEN a neutral fallback shows and never the technical key', () => {
    mockDiscovery([makeItemOp('op-1', 'item-1', TECHNICAL_KEY, { partName: null, brand: null, partNumber: null })])
    renderPanel()
    expect(screen.getByText(deInventory.bulk.adjustPrice.discovery.unknownPart)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain(TECHNICAL_KEY)
    expect(document.body.innerHTML).not.toContain(TECHNICAL_KEY)
  })

  it('WHEN a catalog part is listed THEN name and part number show and the technical key does not', () => {
    mockDiscovery([
      makeItemOp('op-1', 'item-1', TECHNICAL_KEY, { partName: 'Ölfilter', brand: 'Bosch', partNumber: '1109.AL' }),
    ])
    renderPanel()
    expect(screen.getByText('Ölfilter')).toBeInTheDocument()
    expect(screen.getByText('Bosch · 1109.AL')).toBeInTheDocument()
    expect(document.body.innerHTML).not.toContain(TECHNICAL_KEY)
  })

  it('WHEN a conflict offers a new preview THEN it receives the real part name', () => {
    const onNewPreview = vi.fn()
    mockDiscovery([makeItemOp('op-1', 'item-1', 'SKU-1', { state: 'CONFLICT', partName: 'Ölfilter' })])
    renderPanel(onNewPreview)
    fireEvent.click(screen.getByRole('button', { name: deInventory.bulk.adjustPrice.newPreview }))
    expect(onNewPreview).toHaveBeenCalledWith({ id: 'item-1', sku: 'SKU-1', name: 'Ölfilter' })
  })
})
