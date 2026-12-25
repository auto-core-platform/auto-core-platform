import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as brandApi from '@/api/brands'
import * as orderFileApi from '@/api/order-files'
import type { OrderFormat, OrderSetting } from '@/api/order-files'
import type { Vendor } from '@/api/types'
import { changeUiLanguage } from '@/lib/i18n'
import { NEW_FORMAT } from './order-format-draft'
import { VendorOrderingTab } from './VendorOrderingTab'

const accessRole = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRole.role) }))
vi.mock('@/api/order-files')
vi.mock('@/api/brands')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const vendor = { id: 'vendor-1', own_customer_number: 'K-100', supportedBrands: [{ id: 7, name: 'Marke A' }] } as Vendor

const format: OrderFormat = { id: 'format-1', name: 'CSV Teile', kind: 'CONFIGURABLE', spec: NEW_FORMAT }

const setting: OrderSetting = {
  id: 'set-1',
  brandId: null,
  brandName: null,
  method: 'FILE',
  formatId: 'format-1',
  portalUrl: null,
  customerNumber: 'K-100',
  orderTypes: [],
}

describe('VendorOrderingTab (AUT-4579)', () => {
  const saveSetting = vi.fn()
  const removeSetting = vi.fn()
  const saveFormat = vi.fn()
  const preview = vi.fn()

  const data = (settings: OrderSetting[], formats: OrderFormat[], isError = false) => {
    vi.mocked(orderFileApi.useOrderSettings).mockReturnValue({ data: isError ? undefined : settings, isError } as never)
    vi.mocked(orderFileApi.useOrderFormats).mockReturnValue({ data: formats } as never)
  }

  beforeEach(() => {
    accessRole.role = 'ADMIN'
    saveSetting.mockResolvedValue({})
    saveFormat.mockResolvedValue({})
    vi.mocked(brandApi.useBrands).mockReturnValue({ data: [] } as never)
    vi.mocked(orderFileApi.useOrderPreviewSources).mockReturnValue({
      data: [{ id: 'po-1', orderNumber: 'B-1' }],
    } as never)
    vi.mocked(orderFileApi.useOrderSetupMutations).mockReturnValue({
      saveSetting: { mutateAsync: saveSetting, isPending: false },
      removeSetting: { mutate: removeSetting },
      saveFormat: { mutateAsync: saveFormat, isPending: false },
      removeFormat: { mutate: vi.fn() },
      previewFormat: { mutate: preview, isError: false, data: undefined },
    } as never)
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

  it('WHEN nothing is set up THEN the tab says orders go by e-mail as before', () => {
    data([], [])
    render(<VendorOrderingTab vendor={vendor} />)
    expect(screen.getByText('Noch keine Einstellung: Versand per E-Mail wie bisher.')).toBeInTheDocument()
    expect(screen.getByText('Noch kein Format.')).toBeInTheDocument()
  })

  it('WHEN loading the settings fails THEN an error shows instead of the empty text', () => {
    data([], [], true)
    render(<VendorOrderingTab vendor={vendor} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Einstellungen konnten nicht geladen werden.')
    expect(screen.queryByText('Noch keine Einstellung: Versand per E-Mail wie bisher.')).toBeNull()
  })

  it('WHEN a file setting has no format THEN saving is disabled with the reason, and works once chosen', async () => {
    data([], [format])
    render(<VendorOrderingTab vendor={vendor} />)
    click('Einstellung hinzufügen')
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Speichern' })).toBeDisabled()
    expect(within(dialog).getByText('Dateiformat wählen')).toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText('Marke'), { target: { value: '7' } })
    fireEvent.change(within(dialog).getByLabelText('Dateiformat'), { target: { value: 'format-1' } })
    click('Bestellart hinzufügen')
    fireEvent.change(within(dialog).getByLabelText('Bestellart 1'), { target: { value: 'Eil' } })
    fireEvent.change(within(dialog).getByLabelText('Code 1'), { target: { value: 'E' } })
    await act(async () => click('Speichern'))
    expect(saveSetting).toHaveBeenCalledWith({
      brandId: 7,
      method: 'FILE',
      formatId: 'format-1',
      portalUrl: null,
      customerNumber: null,
      orderTypes: [{ name: 'Eil', code: 'E' }],
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('WHEN the portal address is not https THEN saving is disabled with the reason', () => {
    data([setting], [format])
    render(<VendorOrderingTab vendor={vendor} />)
    click('Standard (alle Marken) bearbeiten')
    fireEvent.change(screen.getByLabelText('Portaladresse (https)'), { target: { value: 'http://portal.example.com' } })
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    expect(screen.getByText('Adresse muss mit https:// beginnen')).toBeInTheDocument()
  })

  it('WHEN a setting is removed THEN its id is sent', () => {
    data([setting], [format])
    render(<VendorOrderingTab vendor={vendor} />)
    click('Standard (alle Marken) löschen')
    expect(removeSetting).toHaveBeenCalledWith('set-1', expect.any(Object))
  })

  it('WHEN a new format is named, previewed and saved THEN the preview uses a real order before saving', async () => {
    data([], [])
    render(<VendorOrderingTab vendor={vendor} />)
    click('Format hinzufügen')
    expect(screen.getByText('Name fehlt')).toBeInTheDocument()
    click('Vorschau')
    expect(preview).toHaveBeenCalledWith({ spec: NEW_FORMAT, purchaseOrderId: 'po-1' })
    expect(saveFormat).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Neu' } })
    fireEvent.change(screen.getByLabelText('Dateityp'), { target: { value: 'FIXED' } })
    expect(screen.getByText('Jede Spalte braucht eine Länge')).toBeInTheDocument()
    for (const input of screen.getAllByLabelText('Länge')) fireEvent.change(input, { target: { value: '10' } })
    click('Spalte 2 nach oben')
    await act(async () => click('Speichern'))
    expect(saveFormat).toHaveBeenCalledWith({
      id: undefined,
      name: 'Neu',
      spec: {
        ...NEW_FORMAT,
        fileType: 'FIXED',
        columns: [
          { field: 'quantity', length: 10 },
          { field: 'partNumber', length: 10 },
        ],
      },
    })
  })

  it('WHEN the role may not send orders THEN the settings are read-only', () => {
    accessRole.role = 'TECH'
    data([setting], [format])
    render(<VendorOrderingTab vendor={vendor} />)
    expect(screen.getByTestId('order-setting')).toHaveTextContent('Bestelldatei · CSV Teile · K-100')
    expect(screen.queryByRole('button', { name: 'Einstellung hinzufügen' })).toBeNull()
    expect(screen.queryByRole('button', { name: /bearbeiten|löschen/ })).toBeNull()
  })

  it('WHEN the UI is English THEN the tab is English', async () => {
    await changeUiLanguage('en')
    data([], [])
    render(<VendorOrderingTab vendor={vendor} />)
    expect(screen.getByRole('button', { name: 'Add setting' })).toBeInTheDocument()
  })
})
