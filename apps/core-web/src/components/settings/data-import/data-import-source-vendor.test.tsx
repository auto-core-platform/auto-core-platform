import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

import * as importsApi from '@/api/imports'
import * as vendorsApi from '@/api/vendors'

import deFinance from '../../../../../../locales/de/finance.json'
import deSettings from '../../../../../../locales/de/settings.json'

import {
  installImportApiMocks,
  renderImportSettingsTab,
  selectVendor,
  setMockImportSources,
  sourceSystemTrigger,
} from './data-import-settings-tab.spec.support'

vi.mock('@/api/vendors', () => ({ useVendors: vi.fn(), useVendor: vi.fn() }))
vi.mock('@/api/margin-rules', () => ({ usePriceJumpThreshold: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('./parse-import-csv-client', () => ({ parseImportCsvFile: vi.fn(), sha256HexFromFile: vi.fn() }))
vi.mock('./use-import-job-polling', () => ({
  useImportJobPolling: vi.fn(() => ({ data: null })),
  useSyncBackgroundDryRunJob: vi.fn(),
}))
vi.mock('@/api/imports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/imports')>()
  return {
    ...actual,
    useImportTemplate: vi.fn(),
    useImportEntityTypes: vi.fn(),
    useImportSources: vi.fn(),
    useCreateImportSource: vi.fn(),
    useUpdateImportSource: vi.fn(),
    useDeleteImportSource: vi.fn(),
    useImportMappingProfiles: vi.fn(),
    useImportDryRun: vi.fn(),
    useApplyImportJob: vi.fn(),
    useCreateImportMappingProfile: vi.fn(),
    useImportJobRows: vi.fn(),
    downloadImportTemplateCsv: vi.fn(),
    downloadImportErrorRowsCsv: vi.fn(),
  }
})

const source = deSettings.dataImport.source
const combobox = deFinance.purchaseInvoices.vendorCombobox
const vendors = Array.from({ length: 150 }, (_, index) => ({ id: `v-${index + 1}`, name: `Teile ${index + 1} Müller` }))
const PRICE_LIST_URL = '/settings/data-import?entity=SUPPLIER_PRICE_LIST'

const vendorTrigger = () => screen.getByRole('combobox', { name: source.vendorLabel })
const continueButton = () => screen.getByRole('button', { name: source.continue })

function mockCreateSource(mutateAsync: Mock) {
  ;(importsApi.useCreateImportSource as Mock).mockReturnValue({ mutateAsync, isPending: false })
}

function openNewSourceForm() {
  fireEvent.click(screen.getByRole('button', { name: source.newSource }))
  return screen.getByLabelText(source.newSourceName)
}

describe('Price list import: vendor and source system in step 1 (AUT-3730)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    installImportApiMocks({ vendors })
  })

  afterEach(cleanup)

  it('WHEN a supplier beyond the first 100 is searched THEN it can be selected', async () => {
    renderImportSettingsTab({ initialEntries: [PRICE_LIST_URL] })
    expect(continueButton()).toBeDisabled()

    await selectVendor('Teile 150 Müller')

    expect(vendorTrigger()).toHaveTextContent('Teile 150 Müller')
    expect(continueButton()).toBeEnabled()
  })

  it('WHEN no supplier matches the search THEN the picker says so', () => {
    renderImportSettingsTab({ initialEntries: [PRICE_LIST_URL] })

    fireEvent.click(vendorTrigger())
    fireEvent.change(screen.getByPlaceholderText(combobox.searchPlaceholder), { target: { value: 'zzzz' } })

    expect(screen.getByText(combobox.empty)).toBeInTheDocument()
  })

  it('WHEN opened from a supplier file beyond the loaded list THEN the name is prefilled', () => {
    ;(vendorsApi.useVendors as Mock).mockReturnValue({ data: { data: [] } })

    renderImportSettingsTab({ initialEntries: [`${PRICE_LIST_URL}&vendorId=v-150`] })

    expect(vendorTrigger()).toHaveTextContent('Teile 150 Müller')
  })

  it('WHEN a source system is created in the step THEN it is selected and the wizard continues', async () => {
    setMockImportSources([])
    const created = { id: 's-1', key: 'teile-7-mueller', label: 'Teile 7 Müller', is_default: true, created_at: '', updated_at: '' }
    const mutateAsync = vi.fn(async () => {
      setMockImportSources([created])
      return created
    })
    mockCreateSource(mutateAsync)
    renderImportSettingsTab({ initialEntries: [`${PRICE_LIST_URL}&vendorId=v-7`] })

    expect(openNewSourceForm()).toHaveValue('Teile 7 Müller')
    fireEvent.click(screen.getByRole('button', { name: source.newSourceCreate }))

    await waitFor(() => expect(continueButton()).toBeEnabled())
    expect(mutateAsync).toHaveBeenCalledWith({ key: 'teile-7-mueller', label: 'Teile 7 Müller' })
    expect(sourceSystemTrigger()).toHaveTextContent('Teile 7 Müller')
    expect(screen.queryByLabelText(source.newSourceName)).not.toBeInTheDocument()
  })

  it('WHEN creating the source system fails THEN the form stays and the error is shown', async () => {
    setMockImportSources([])
    mockCreateSource(vi.fn().mockRejectedValue(new Error('409')))
    renderImportSettingsTab({ initialEntries: [`${PRICE_LIST_URL}&vendorId=v-7`] })

    openNewSourceForm()
    fireEvent.click(screen.getByRole('button', { name: source.newSourceCreate }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSettings.dataImport.sources.toastCreateFailed))
    expect(screen.getByLabelText(source.newSourceName)).toHaveValue('Teile 7 Müller')
    expect(continueButton()).toBeDisabled()
  })

  it('WHEN the source system name is empty THEN Create is disabled with its reason', () => {
    renderImportSettingsTab()

    expect(openNewSourceForm()).toHaveValue('')

    expect(screen.getByRole('button', { name: source.newSourceCreate })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(source.newSourceNameRequired)
  })
})
