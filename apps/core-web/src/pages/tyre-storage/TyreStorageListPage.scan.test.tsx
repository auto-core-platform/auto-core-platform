import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import * as tyreStorageApi from '@/api/tyre-storage'
import * as tyreStorageListApi from '@/api/tyre-storage-list'
import * as locationsApi from '@/api/locations'
import { closeTyreLabelScanner, useTyreLabelScanRequest } from '@/features/tyre-qr/tyre-label-scan-store'
import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../locales/de/inventory.json'
import TyreStorageListPage from './TyreStorageListPage'

const flag = vi.hoisted(() => ({ enabled: true }))

registerGermanUiForTests()
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/tyre-storage')
vi.mock('@/api/tyre-storage-list')
vi.mock('@/api/locations')
vi.mock('@/features/tyre-qr/use-tyre-qr-scan-enabled', () => ({
  useTyreQrScanEnabled: () => flag.enabled,
}))
vi.mock('@/components/sales/CustomerSearch', () => ({ CustomerSearch: () => <div /> }))
vi.mock('@/features/tyre-storage/TyreSetFormDialog', () => ({ TyreSetFormDialog: () => null }))

const SET_ID = '3f2a9c1e-5b7d-4e86-9a10-c2d4e6f80a1b'

function ScanRequestProbe() {
  const request = useTyreLabelScanRequest()
  return <p data-testid="scan-request">{request.open ? `open:${request.code ?? 'camera'}` : 'closed'}</p>
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/workshop/tyre-storage']}>
        <TyreStorageListPage />
        <ScanRequestProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('TyreStorageListPage label scan (AUT-1136)', () => {
  beforeEach(() => {
    flag.enabled = true
    vi.mocked(tyreStorageListApi.useTyreSetListState).mockReturnValue({
      rows: [],
      tableProps: { pageCount: 1, isLoading: false },
    } as never)
    vi.mocked(tyreStorageApi.useDueTyreSets).mockReturnValue({ data: { data: [] }, isLoading: false } as never)
    vi.mocked(locationsApi.useLocations).mockReturnValue({ data: [] } as never)
  })
  afterEach(() => {
    act(() => closeTyreLabelScanner())
    cleanup()
  })

  it('opens the scanner sheet from the list header button', () => {
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Reifenetikett scannen' }))

    expect(screen.getByTestId('scan-request')).toHaveTextContent('open:camera')
  })

  it('shows no scan button with the flag off', () => {
    flag.enabled = false
    const { container } = renderPage()

    expect(container.querySelector('[data-action-id="workshop.scanTyreLabel"]')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reifenetikett scannen' })).not.toBeInTheDocument()
  })

  it('opens the set when a label URL is pasted into the plate search', () => {
    renderPage()
    const search = screen.getByPlaceholderText(deInventory.tyreStorage.list.filters.searchPlateVin)

    fireEvent.paste(search, { clipboardData: { getData: () => `https://app.example/workshop/tyre-storage/${SET_ID}` } })

    expect(screen.getByTestId('scan-request')).toHaveTextContent(`open:https://app.example/workshop/tyre-storage/${SET_ID}`)
  })

  it('opens the set when a keyboard-wedge scanner types the code and presses Enter', () => {
    renderPage()
    const search = screen.getByPlaceholderText(deInventory.tyreStorage.list.filters.searchPlateVin)

    fireEvent.change(search, { target: { value: '3F2A9C1E' } })
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(screen.getByTestId('scan-request')).toHaveTextContent('open:3F2A9C1E')
  })

  it('keeps a plate search a plate search and ignores pasted labels with the flag off', () => {
    flag.enabled = false
    renderPage()
    const search = screen.getByPlaceholderText(deInventory.tyreStorage.list.filters.searchPlateVin)

    fireEvent.paste(search, { clipboardData: { getData: () => SET_ID } })
    fireEvent.change(search, { target: { value: 'W-1130QA' } })
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(screen.getByTestId('scan-request')).toHaveTextContent('closed')
  })
})
