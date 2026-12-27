import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InventoryCountLine } from '@/api/inventory-counts'
import { InventoryCountLines } from './InventoryCountLines'
import { findScannedLines, linesWithHeld } from './inventory-count-quantity-scan'
import type { LineFilter } from './inventory-count-logic'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/inventory', () => ({ useInventory: () => ({ data: undefined, isFetching: false }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => null }))
vi.mock('@/features/actions/use-current-record-actions', () => ({ usePublishMountedRecordActions: () => undefined }))
vi.mock('./InventoryCountAddLineControl', () => ({ useOpenAddLineWithItem: () => vi.fn() }))

const line = (id: string, sku: string, extra: Partial<InventoryCountLine> = {}) =>
  ({
    id,
    sku,
    itemName: sku,
    unit: 'pcs',
    ean: null,
    oemNormalized: [],
    locationCode: `BIN-${id}`,
    expectedQtySnapshot: null,
    countedQty: null,
    implausible: false,
    recountRequested: false,
    entries: [],
    ...extra,
  }) as unknown as InventoryCountLine

const FIRST = line('1', '0986494123')
const SECOND = line('2', '12345', { ean: '4009026100071' })
const onEnter = vi.fn()

/** The list as the page runs it: a saved quantity lands on the line, 25 is conspicuous until entered twice. */
function Harness({ initialFilter = 'all' }: { initialFilter?: LineFilter }) {
  const [lines, setLines] = useState([FIRST, SECOND])
  const [filter, setFilter] = useState<LineFilter>(initialFilter)
  const [verdicts] = useState(() => new Map<string, boolean>())
  return (
    <InventoryCountLines
      lines={lines}
      status="COUNTING"
      filter={filter}
      onFilterChange={setFilter}
      actions={{
        count: { id: 'c1', status: 'COUNTING', countNumber: 'IV-1' },
        canEnter: true,
        canRequestRecount: false,
        onRequestRecount: vi.fn(),
        isWriting: false,
        queued: [],
        isImplausible: (id) => verdicts.get(id) ?? false,
        onEnter: async (entered, quantity) => {
          await onEnter(entered.id, quantity)
          const implausible = quantity === 25 && entered.countedQty !== '25'
          verdicts.set(entered.id, implausible)
          setLines((current) => current.map((row) => (row.id === entered.id ? { ...row, countedQty: String(quantity), implausible } : row)))
          return 'saved'
        },
      }}
    />
  )
}

const field = (sku: string) => screen.getByRole('textbox', { name: new RegExp(`Menge ${sku} in `) })
const searchField = () => screen.getByRole('textbox', { name: /SKU, EAN/ })

/** Types into the focused field and presses Enter; `gapMs` 0 is a scanner, 70 a person. */
async function typeAndEnter(text: string, gapMs = 0) {
  const input = document.activeElement as HTMLInputElement
  let typed = input.value
  for (const key of text) {
    if (gapMs) await act(() => new Promise((resolve) => setTimeout(resolve, gapMs)))
    fireEvent.keyDown(input, { key })
    typed += key
    fireEvent.change(input, { target: { value: typed } })
  }
  // jsdom does not submit a form on Enter by itself.
  const unhandled = fireEvent.keyDown(input, { key: 'Enter' })
  if (unhandled && input.form) await act(async () => void fireEvent.submit(input.form!))
}

const scan = (code: string) => typeAndEnter(code)
const type = (text: string) => typeAndEnter(text, 70)

function renderList(filter?: LineFilter) {
  render(
    <MemoryRouter>
      <Harness initialFilter={filter} />
    </MemoryRouter>,
  )
}

/** First scan: part number plus Enter in the search field. */
async function scanFirstPart() {
  act(() => searchField().focus())
  await scan('0986494123')
  expect(field('0986494123')).toHaveFocus()
}

beforeEach(() => {
  vi.clearAllMocks()
  onEnter.mockResolvedValue(undefined)
})

describe('scan into a quantity field (AUT-3158)', () => {
  it('two scans in a row save nothing and name the open position', async () => {
    renderList()
    await scanFirstPart()

    await scan('12345')

    expect(onEnter).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith('Menge für 0986494123 fehlt noch')
    expect(field('12345')).toHaveFocus()
    expect(field('12345')).toHaveValue('')
  })

  it('takes a scanned EAN with letters or digits the count does not know as a scan', async () => {
    renderList()
    await scanFirstPart()

    await scan('AB-99887')

    expect(onEnter).not.toHaveBeenCalled()
    expect(searchField()).toHaveValue('AB-99887')
    expect(searchField()).toHaveFocus()
    expect(screen.getByText('Keine passenden Positionen.')).toBeInTheDocument()
  })

  it('takes a slowly typed known part number plus Enter as a scan', async () => {
    renderList()
    await scanFirstPart()

    await type('12345')

    expect(onEnter).not.toHaveBeenCalled()
    expect(field('12345')).toHaveFocus()
  })

  it('saves a hand-typed quantity as before and returns to the search field', async () => {
    renderList()
    await scanFirstPart()

    await type('10')

    expect(onEnter).toHaveBeenCalledWith('1', 10)
    await waitFor(() => expect(searchField()).toHaveFocus())
    expect(toast.success).toHaveBeenCalled()
  })

  it('keeps the focus on a conspicuous quantity until it is entered again, even when the filter would drop the line', async () => {
    renderList('uncounted')
    await scanFirstPart()

    await type('25')

    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith('Auffällig: Menge für 0986494123 bestätigen'))
    expect(field('0986494123')).toHaveFocus()
    await scan('12345')
    expect(toast.warning).toHaveBeenLastCalledWith('Erst Menge für 0986494123 bestätigen')
    expect(field('0986494123')).toHaveFocus()
    expect(onEnter).toHaveBeenCalledTimes(1)

    await type('25')

    await waitFor(() => expect(searchField()).toHaveFocus())
    expect(onEnter).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('textbox', { name: /Menge 0986494123 in / })).toBeNull()
  })

  it('leaves the focus and the typed value in another line when the conspicuous answer arrives late', async () => {
    let answer: () => void = () => undefined
    onEnter.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)))
    renderList()
    act(() => field('0986494123').focus())
    await type('25')
    act(() => field('12345').focus())
    fireEvent.change(field('12345'), { target: { value: '1' } })

    await act(async () => answer())

    expect(toast.warning).toHaveBeenCalledWith('Auffällig: Menge für 0986494123 bestätigen')
    expect(field('12345')).toHaveFocus()
    expect(field('12345')).toHaveValue('1')
  })

  it('saves a typed quantity with a separator although its digits equal a part number', async () => {
    renderList()
    await scanFirstPart()

    await type('12.345')

    expect(onEnter).toHaveBeenCalledWith('1', 12345)
  })

  it('ignores a scan while the entry is still being saved', async () => {
    let answer: () => void = () => undefined
    onEnter.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)))
    renderList()
    await scanFirstPart()
    await type('10')

    await scan('12345')

    expect(toast.warning).toHaveBeenCalledWith('0986494123 wird gespeichert. Erneut scannen.')
    expect(field('0986494123')).toHaveFocus()
    expect(onEnter).toHaveBeenCalledTimes(1)
    await act(async () => answer())
  })
})

describe('scan helpers (AUT-3158)', () => {
  it('matches only whole codes of at least four characters', () => {
    expect(findScannedLines([FIRST, SECOND], '4009026100071')).toEqual([SECOND])
    expect(findScannedLines([FIRST, SECOND], '098 649-4123')).toEqual([FIRST])
    expect(findScannedLines([FIRST, SECOND], '098649')).toEqual([])
    expect(findScannedLines([line('3', '12')], '12')).toEqual([])
  })

  it('keeps a held line past the filter but not past the search', () => {
    const counted = line('1', 'A-100', { countedQty: '1' })
    expect(linesWithHeld([counted, SECOND], '', 'uncounted', '1')).toEqual([counted, SECOND])
    expect(linesWithHeld([counted, SECOND], '12345', 'uncounted', '1')).toEqual([SECOND])
    expect(linesWithHeld([counted, SECOND], '', 'uncounted', null)).toEqual([SECOND])
  })
})
