import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InventoryItem } from '@/api/types'
import deInventory from '../../../../locales/de/inventory.json'
import { formatNumber } from '@/lib/format'
import {
  InventoryDefaultLocationCell,
  InventoryDescriptionCell,
  InventoryLocationCell,
  InventoryOnOrderCell,
  InventoryPartCell,
  InventoryQuantityCell,
  InventoryStatusCell,
} from './inventory-list-cells'

const item = (quantity_available: number): InventoryItem => ({
  id: 'item-1',
  sku: 'OF-1007-MAH',
  name: 'Ölfilter',
  brand: 'Mahle',
  price: 12,
  status: 'IN_STOCK',
  quantity_available,
  unit: 'pcs',
  warehouse_location: 'A-1',
  revision: 0,
})

describe('InventoryQuantityCell (AUT-1439)', () => {
  afterEach(cleanup)

  it('WHEN the quantity is above 999 THEN the de-AT number format is used', () => {
    render(<InventoryQuantityCell item={item(12345)} />)
    expect(screen.getByText(`${formatNumber(12345)} Stk.`)).toBeInTheDocument()
  })

  it.each([
    ['l', '5 l'],
    ['m', '5 m'],
    ['kg', '5 kg'],
    ['set', '5 Satz'],
  ])('WHEN the item unit is %s THEN the quantity shows it (AUT-1466)', (unit, label) => {
    render(<InventoryQuantityCell item={{ ...item(5), unit }} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it.each([
    // AUT-3142: without a minimum only "nothing left" warns.
    [0, null, true],
    [1, null, false],
    [2, null, false],
    // With a minimum, everything below it warns; the minimum itself is enough.
    [3, 4, true],
    [4, 4, false],
    [14, 4, false],
    [0, 0, true],
  ])('WHEN %i pieces are available and the minimum is %s THEN low-stock marking is %s', (qty, min, low) => {
    render(<InventoryQuantityCell item={{ ...item(qty), min_stock: min }} />)
    const cell = screen.getByText(`${qty} Stk.`)
    expect(cell).toHaveAttribute('data-low-stock', String(low))
    expect(cell.classList.contains('text-destructive')).toBe(low)
    // At 0 the status column says "Nicht auf Lager"; the low-stock label needs stock above 0.
    expect(screen.queryByText('(Niedriger Bestand)') !== null).toBe(low && qty > 0)
  })

  it('WHEN the quantity is missing THEN nothing is rendered', () => {
    const { container } = render(<InventoryQuantityCell item={{ ...item(1), quantity_available: Number.NaN }} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Location cells (AUT-1470)', () => {
  afterEach(cleanup)

  it('WHEN neither a stock location nor a default location exists THEN both cells stay blank (no "k. A.")', () => {
    const empty = { ...item(0), warehouse_location: null, default_location: null }
    const { container } = render(
      <>
        <InventoryLocationCell item={empty} />
        <InventoryDefaultLocationCell item={empty} />
      </>,
    )
    expect(container).toBeEmptyDOMElement()
    expect(container.textContent).not.toContain(deInventory.partsList.notAvailable)
  })

  it('AUT-2292: WHEN a bin holds stock THEN the cell shows "Code — Name", its quantity and "+N" for further bins', () => {
    const row = {
      ...item(32),
      warehouse_location: 'WH-VIE-01-A01 — Regal A',
      warehouse_location_quantity: 6,
      warehouse_location_more: 1,
    }
    const { container } = render(<InventoryLocationCell item={row} />)
    expect(container.textContent).toContain('WH-VIE-01-A01 — Regal A +1')
    expect(container.textContent).toContain('6')
  })

  it('AUT-2292: WHEN only one bin holds stock THEN no "+N" is shown', () => {
    const row = { ...item(6), warehouse_location: 'WH-VIE-01-A01 — Regal A', warehouse_location_quantity: 6, warehouse_location_more: 0 }
    const { container } = render(<InventoryLocationCell item={row} />)
    expect(container.textContent).not.toContain('+')
  })
})

describe('InventoryPartCell brand (AUT-2563)', () => {
  afterEach(cleanup)

  it('WHEN the brand is missing THEN no empty brand line is rendered', () => {
    const { container } = render(<InventoryPartCell item={{ ...item(1), brand: '' }} />)
    expect(container.querySelectorAll('span')).toHaveLength(1)
  })
})

describe('InventoryStatusCell (AUT-2562)', () => {
  afterEach(cleanup)

  it('WHEN a part is superseded THEN "Ersetzt durch X" shows once and no extra "Ersetzt" badge', () => {
    const superseded = { ...item(0), status: 'SUPERSEDED', superseded_by: { id: 'n1', sku: 'NEW-1' } } as InventoryItem
    render(<MemoryRouter><InventoryStatusCell item={superseded} /></MemoryRouter>)
    expect(screen.getAllByText(/Ersetzt/)).toHaveLength(1)
    expect(screen.getByText('Ersetzt durch NEW-1')).toBeInTheDocument()
  })

  it('WHEN a part is out of stock THEN only "Nicht auf Lager" shows, no low-stock label', () => {
    const out = { ...item(0), status: 'OUT_OF_STOCK' } as InventoryItem
    render(<><InventoryStatusCell item={out} /><InventoryQuantityCell item={out} /></>)
    expect(screen.getByText('Nicht auf Lager')).toBeInTheDocument()
    expect(screen.queryByText(/Niedriger Bestand/)).toBeNull()
  })
})

describe('phone card and tablet columns (AUT-3139)', () => {
  const originalWidth = window.innerWidth
  const originalMatchMedia = window.matchMedia
  afterEach(() => {
    cleanup()
    window.matchMedia = originalMatchMedia
    window.innerWidth = originalWidth
  })

  function viewport(width: number) {
    window.innerWidth = width
    window.matchMedia = (query: string) =>
      ({
        matches: query.startsWith('(min-width: 768px)') && width >= 768 && width <= 1023,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList
  }

  const stored: InventoryItem = { ...item(6), warehouse_location: 'A-01 — Regal A', warehouse_location_quantity: 6 }
  const superseded = { ...item(0), status: 'SUPERSEDED', superseded_by: { id: 'n1', sku: 'NEW-1' } } as InventoryItem
  const ordered: InventoryItem = {
    ...item(1),
    quantity_on_order: 6,
    on_order_sources: [{ kind: 'PURCHASE_ORDER', id: 'po-1', number: 'PO-1', quantity: 6, partner_name: 'Mahle' }],
  }
  const description = (row: InventoryItem, statusColumnShown: boolean) => (
    <MemoryRouter>
      <InventoryDescriptionCell item={row} onDismiss={vi.fn()} onEdit={vi.fn()} statusColumnShown={statusColumnShown} />
    </MemoryRouter>
  )

  it.each([
    ['phone', 390, true, true],
    ['tablet without the location column', 768, false, true],
    ['tablet with the location column turned on', 768, true, false],
    ['desktop', 1280, true, false],
    ['desktop with the location column hidden', 1280, false, false],
  ])('WHEN shown on a %s THEN the location under the part number follows the layout', (_name, width, columnShown, expected) => {
    viewport(width)
    render(<InventoryPartCell item={stored} locationColumnShown={columnShown} />)
    expect(screen.queryByText(/A-01 — Regal A/) !== null).toBe(expected)
  })

  it('WHEN the location is under the part number THEN the CSV export skips it', () => {
    viewport(768)
    render(<InventoryPartCell item={stored} locationColumnShown={false} />)
    expect(screen.getByText(/A-01 — Regal A/).closest('[data-csv-skip]')).not.toBeNull()
  })

  it('WHEN a tablet hides the status column THEN the successor stands under the description', () => {
    viewport(768)
    render(description(superseded, false))
    expect(screen.getByRole('link', { name: 'Ersetzt durch NEW-1' })).toHaveAttribute('href', '/inventory/n1/ledger')
  })

  it.each([
    ['the status column is turned on', 768, true],
    ['the viewport is desktop', 1280, false],
  ])('WHEN %s THEN the description shows no successor', (_name, width, statusColumnShown) => {
    viewport(width)
    render(description(superseded, statusColumnShown))
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('WHEN a tablet lists a part on order THEN only the total shows', () => {
    viewport(768)
    render(<MemoryRouter><InventoryOnOrderCell item={ordered} /></MemoryRouter>)
    expect(screen.getByText('6 Stk.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('WHEN a desktop lists a part on order THEN the order links stay', () => {
    viewport(1280)
    render(<MemoryRouter><InventoryOnOrderCell item={ordered} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: /PO-1/ })).toBeInTheDocument()
  })

  it('WHEN a tablet lists a part with nothing on order THEN the cell is empty', () => {
    viewport(768)
    const { container } = render(<MemoryRouter><InventoryOnOrderCell item={item(1)} /></MemoryRouter>)
    expect(container).toBeEmptyDOMElement()
  })
})
