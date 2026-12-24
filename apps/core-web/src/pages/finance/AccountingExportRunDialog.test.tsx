import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import deSettings from '../../../../../locales/de/settings.json'
import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { accessForRole } from '@/access/test-access'
import { AccountingExportRunDialog } from './AccountingExportRunDialog'

registerGermanUiForTests()

const previewMutateAsync = vi.fn()
const generateMutateAsync = vi.fn()
const download = vi.fn()

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

vi.mock('@/api/useAccountingExports', () => ({
  usePreviewAccountingExport: () => ({ mutateAsync: previewMutateAsync }),
  useGenerateAccountingExport: () => ({ mutateAsync: generateMutateAsync, isPending: false }),
  downloadAccountingExportCsv: (...args: unknown[]) => download(...args),
}))

const scope = { legalEntityId: 'le-1', dateFrom: '2026-11-01', dateTo: '2026-11-30' }

const preview = {
  profileVersion: 1,
  previewHash: 'hash-1',
  documentCount: 2,
  rowCount: 4,
  totals: [],
  blockers: [],
  leftOut: { documentCount: 0, grossTotal: '0.00', documents: [] },
  overlaps: [] as unknown[],
  canGenerate: true,
}

const renderDialog = () =>
  render(
    <MemoryRouter>
      <AccountingExportRunDialog scope={scope} onClose={() => {}} />
    </MemoryRouter>,
  )

const createButton = () => screen.getByRole('button', { name: deSettings.accountingExport.actions.generate })

describe('AccountingExportRunDialog (AUT-2892)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('loads the preview at once, creates the file and offers the download', async () => {
    previewMutateAsync.mockResolvedValue(preview)
    generateMutateAsync.mockResolvedValue({ id: 'export-1', sha256: 'abc', documentCount: 2, leftOutCount: 0 })
    download.mockResolvedValue({ blob: new Blob(['x']), filename: 'export.csv' })
    renderDialog()

    await screen.findByText(deSettings.accountingExport.preview.title)
    expect(previewMutateAsync).toHaveBeenCalledTimes(1)
    expect(previewMutateAsync).toHaveBeenCalledWith(scope)
    fireEvent.click(createButton())

    fireEvent.click(await screen.findByRole('button', { name: deSettings.accountingExport.actions.download }))
    expect(generateMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ ...scope, previewHash: 'hash-1', acknowledgeOverlap: false }),
    )
    await waitFor(() => expect(download).toHaveBeenCalledWith('export-1', 'abc'))
  })

  it('WHEN the rounding account is missing THEN the blocker links to the profile field', async () => {
    previewMutateAsync.mockResolvedValue({
      ...preview,
      canGenerate: false,
      blockers: [{ code: 'ROUNDING_ACCOUNT_MISSING', message: 'Rounding account missing.' }],
    })
    renderDialog()

    expect(
      await screen.findByRole('link', { name: deSettings.accountingExport.settingsLinks.roundingAccount }),
    ).toHaveAttribute('href', '/settings/finance?subtab=accounting-export&legalEntityId=le-1#profile-rounding-account')
  })

  it('WHEN a blocker needs a setting THEN its link leads to the settings page, not the current page', async () => {
    previewMutateAsync.mockResolvedValue({
      ...preview,
      canGenerate: false,
      blockers: [{ code: 'EXPORT_SCOPE_INCOMPLETE', message: 'Scope incomplete.' }],
    })
    renderDialog()

    expect(
      await screen.findByRole('link', { name: deSettings.accountingExport.settingsLinks.sites }),
    ).toHaveAttribute('href', '/settings?tab=sites')
  })

  it('WHEN runs overlap THEN Erstellen waits for the confirmation', async () => {
    previewMutateAsync.mockResolvedValue({
      ...preview,
      overlaps: [{ id: 'o1', dateFrom: '2026-11-01', dateTo: '2026-11-30', documentCount: 1, createdAt: '2026-12-01T10:00:00.000Z', fileSha256: 'abc', changesSinceRun: { cancelled: [], changed: [], added: [] } }],
    })
    renderDialog()

    await screen.findByText(deSettings.accountingExport.overlap.title)
    expect(createButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deSettings.accountingExport.generateReason.overlap)
    expect(screen.getByTestId('accounting-export-changes')).toHaveTextContent(deSettings.accountingExport.changes.none)

    fireEvent.click(screen.getByRole('checkbox'))
    expect(createButton()).toBeEnabled()
  })

  it('WHEN the preview fails THEN the error shows with a retry', async () => {
    previewMutateAsync.mockRejectedValueOnce(Object.assign(new Error('nope'), { status: 403 })).mockResolvedValue(preview)
    renderDialog()

    expect(await screen.findByRole('alert')).toHaveTextContent(deSettings.accountingExport.forbidden)
    expect(createButton()).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))

    expect(await screen.findByText(deSettings.accountingExport.preview.title)).toBeInTheDocument()
  })

  it('WHEN the period has no documents THEN the preview says so and nothing can be created', async () => {
    previewMutateAsync.mockResolvedValue({ ...preview, documentCount: 0, rowCount: 0, canGenerate: false })
    renderDialog()

    expect(await screen.findByText(deSettings.accountingExport.preview.emptyPeriod)).toBeInTheDocument()
    expect(createButton()).toBeDisabled()
    expect(screen.getByRole('dialog', { name: deFinance.actions.createExport })).toBeInTheDocument()
  })
})
