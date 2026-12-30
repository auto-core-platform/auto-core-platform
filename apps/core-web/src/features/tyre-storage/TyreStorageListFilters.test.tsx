import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../locales/de/inventory.json'
import { TYRE_STORAGE_FEE_OPEN, TYRE_STORAGE_FILTER_ALL } from './tyre-storage-list-constants'
import { TyreStorageListFilters } from './TyreStorageListFilters'

registerGermanUiForTests()

vi.mock('@/features/tyre-qr/use-tyre-qr-scan-enabled', () => ({ useTyreQrScanEnabled: () => false }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: () => <div data-testid="customer-search" />,
}))

function renderFilters(overrides: Partial<React.ComponentProps<typeof TyreStorageListFilters>> = {}) {
  return render(
    <TyreStorageListFilters
      viewMode="all"
      search=""
      onSearchChange={vi.fn()}
      season={TYRE_STORAGE_FILTER_ALL}
      onSeasonChange={vi.fn()}
      status={TYRE_STORAGE_FILTER_ALL}
      onStatusChange={vi.fn()}
      locationId={TYRE_STORAGE_FILTER_ALL}
      onLocationIdChange={vi.fn()}
      customerFilter={null}
      onCustomerFilterChange={vi.fn()}
      dueFrom=""
      onDueFromChange={vi.fn()}
      dueTo=""
      onDueToChange={vi.fn()}
      fee={TYRE_STORAGE_FILTER_ALL}
      onFeeChange={vi.fn()}
      condition={TYRE_STORAGE_FILTER_ALL}
      onConditionChange={vi.fn()}
      storageLocations={[
        { id: 'loc-1', code: 'QA1130R-R01', name: 'QA1130R Regal 01', type: 'customer_storage' },
      ]}
      {...overrides}
    />,
  )
}

describe('TyreStorageListFilters', () => {
  it('AUT-4196: offers the tread and age filters and reports the pick', async () => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
      scrollIntoView: () => undefined,
    })
    const onConditionChange = vi.fn()
    renderFilters({ onConditionChange })
    fireEvent.pointerDown(screen.getByTestId('tyre-condition-filter'), { button: 0, ctrlKey: false, pointerType: 'mouse' })
    const listbox = await screen.findByRole('listbox')
    expect(within(listbox).getByRole('option', { name: deInventory.tyreStorage.list.filters.tooOld })).toBeInTheDocument()
    fireEvent.click(within(listbox).getByRole('option', { name: deInventory.tyreStorage.list.filters.lowTread }))
    expect(onConditionChange).toHaveBeenCalledWith('LOW_TREAD')
  })

  // AUT-1122 scenario 5
  it('shows code · name in the Lagerort filter options', async () => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
      scrollIntoView: () => undefined,
    })
    renderFilters()
    const trigger = screen
      .getAllByText(deInventory.tyreStorage.list.filters.location)
      .map((label) => label.parentElement!.querySelector('button[role="combobox"]'))
      .find((candidate): candidate is HTMLButtonElement => candidate !== null)!
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    const listbox = await screen.findByRole('listbox')
    expect(within(listbox).getByRole('option', { name: 'QA1130R-R01 · QA1130R Regal 01' })).toBeInTheDocument()
  })

  it('shows active filter count badge on the mobile Filter toggle button and expands on click', () => {
    renderFilters({
      status: 'IN_STORAGE',
      season: 'WINTER',
      dueFrom: '2026-01-01',
    })
    const filterButton = screen.getByRole('button', { name: /Filter/ })
    expect(filterButton).toHaveAttribute('aria-expanded', 'false')
    expect(within(filterButton).getByText('3')).toBeInTheDocument()

    fireEvent.click(filterButton)
    expect(filterButton).toHaveAttribute('aria-expanded', 'true')
  })

  // Regression: the toggle's aria-controls named no element, so assistive tech could not reach the panel it expands.
  it('points the mobile Filter toggle at the filter panel it expands', () => {
    renderFilters()
    const filterButton = screen.getByRole('button', { name: /Filter/ })
    const panel = document.getElementById(filterButton.getAttribute('aria-controls') ?? '')
    expect(panel).not.toBeNull()
    expect(within(panel!).getByText(deInventory.tyreStorage.list.filters.season)).toBeInTheDocument()
  })

  it('offers the open-fee filter and reports the choice', async () => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
      scrollIntoView: () => undefined,
    })
    const onFeeChange = vi.fn()
    renderFilters({ onFeeChange })
    fireEvent.pointerDown(screen.getByTestId('tyre-fee-filter'), { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.click(await screen.findByRole('option', { name: deInventory.tyreStorage.list.filters.feeOpen }))
    expect(onFeeChange).toHaveBeenCalledWith(TYRE_STORAGE_FEE_OPEN)
  })

  it('counts the open-fee filter in the mobile badge', () => {
    renderFilters({ fee: TYRE_STORAGE_FEE_OPEN })
    expect(within(screen.getByRole('button', { name: /Filter/ })).getByText('1')).toBeInTheDocument()
  })
})
