import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../../locales/de/settings.json'
import enSettings from '../../../../../../locales/en/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { GermanExportDialog } from './german-export-dialog'
import { GermanExportWarnings } from './german-export-warnings'
import { defaultExportFrom, providerDataFrom } from './provider-retention'
import { openDeadline, reportDeadline } from './tax-report-deadline'

const state = vi.hoisted(() => ({
  query: {} as { data?: unknown; error?: Error; hasNextPage?: boolean; fetchNextPage?: () => void },
  create: vi.fn(),
  resend: vi.fn(),
  download: vi.fn(),
  role: 'ACCOUNTING' as 'ADMIN' | 'ACCOUNTING',
  toastError: vi.fn(),
}))

vi.mock('@/api/cash-register-exports', () => ({
  useGermanExports: () => state.query,
  useCreateGermanExport: () => ({ mutate: state.create, isPending: false }),
  useResendClosing: () => ({ mutate: state.resend, isPending: false }),
  useDownloadGermanExport: () => ({ mutate: state.download, isPending: false }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole(state.role) }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: state.toastError } }))

registerGermanUiForTests()

const t = deSettings.cashRegisters.taxExport

const file = (over: object) => ({
  id: 'f1',
  kind: 'DSFINVK',
  month: null,
  from: '2027-01-01',
  to: '2027-01-31',
  state: 'READY',
  failure: null,
  checksum: 'abc',
  createdAt: '2027-02-01T10:00:00.000Z',
  ...over,
})
const closing = (over: object) => ({
  closingId: 'c1',
  registerName: 'Werkstatt',
  number: 7,
  businessDay: '2027-01-31',
  state: 'ERROR',
  error: 'Unbekannter Steuerschlüssel',
  ...over,
})
const answer = (data: { files?: object[]; closings?: object[]; failedFiles?: object[] } = {}) => {
  state.query = {
    data: { files: data.files ?? [], closings: data.closings ?? [], failedFiles: data.failedFiles ?? [] },
  }
}
const open = () => {
  render(<GermanExportDialog siteId="site-1" />)
  fireEvent.click(screen.getByRole('button', { name: t.open }))
  return within(screen.getByRole('dialog'))
}

describe('German audit export (AUT-4495)', () => {
  beforeEach(() => {
    state.role = 'ACCOUNTING'
    state.create.mockReset()
    state.resend.mockReset()
    state.download.mockReset()
    state.toastError.mockReset()
    answer()
  })
  afterEach(cleanup)

  it('creates the files of a period and says when there are none yet', () => {
    const dialog = open()
    expect(dialog.getByText(t.empty)).toBeInTheDocument()

    fireEvent.click(dialog.getByRole('button', { name: t.create }))

    expect(state.create).toHaveBeenCalledWith(
      { from: expect.stringMatching(/^\d{4}-\d{2}-01$/), to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
      expect.anything(),
    )
  })

  it('downloads a finished file and shows one that is still being prepared', () => {
    answer({ files: [file({}), file({ id: 'f2', kind: 'TSE', state: 'REQUESTED' })] })
    const dialog = open()

    expect(dialog.getByText(t.preparing)).toBeInTheDocument()
    const downloads = dialog.getAllByRole('button', { name: new RegExp(`^${t.download}`) })
    expect(downloads).toHaveLength(1)
    fireEvent.click(downloads[0])

    expect(state.download).toHaveBeenCalledWith('f1', expect.anything())
  })

  it('shows why a monthly archive failed', () => {
    // Not among the listed files: an old failure is still shown.
    answer({ failedFiles: [file({ month: '2027-01', state: 'REQUESTED', failure: 'UNAVAILABLE' })] })
    render(<GermanExportWarnings siteId="site-1" />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      t.archiveFailed.replace('{{kind}}', t.kind.DSFINVK).replace('{{reason}}', t.failure.UNAVAILABLE),
    )
  })

  it('shows the reason of a refused closing; only owner and admin send it again', () => {
    answer({ closings: [closing({})] })
    render(<GermanExportWarnings siteId="site-1" />)
    expect(screen.getByRole('alert')).toHaveTextContent('Unbekannter Steuerschlüssel')
    expect(screen.queryByRole('button', { name: t.resend })).toBeNull()
    cleanup()

    state.role = 'ADMIN'
    render(<GermanExportWarnings siteId="site-1" />)
    fireEvent.click(screen.getByRole('button', { name: t.resend }))

    expect(state.resend).toHaveBeenCalledWith('c1', expect.anything())
  })

  it('says that a transfer is repeated, and nothing while all is well', () => {
    answer({ closings: [closing({ state: 'PENDING', error: 'UNAVAILABLE' })] })
    render(<GermanExportWarnings siteId="site-1" />)
    expect(screen.getByRole('alert')).toHaveTextContent(t.stuck_one.replace('{{count}}', '1'))
    cleanup()

    answer({ closings: [closing({ state: 'SENT', error: null })], files: [file({ month: '2027-01' })] })
    render(<GermanExportWarnings siteId="site-1" />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('loads older files on request', () => {
    answer({ files: [file({})] })
    const fetchNextPage = vi.fn()
    state.query = { ...state.query, hasNextPage: true, fetchNextPage }
    const dialog = open()

    fireEvent.click(dialog.getByRole('button', { name: t.more }))

    expect(fetchNextPage).toHaveBeenCalledTimes(1)
  })

  it('refuses a period that the provider no longer holds and says where the older data is', () => {
    const dialog = open()
    const from = dialog.getByLabelText(deSettings.cashRegisters.export.from)

    fireEvent.change(from, { target: { value: '01.01.2000' } })
    fireEvent.blur(from)

    expect(dialog.getByRole('button', { name: t.create })).toBeDisabled()
    expect(dialog.getByText(new RegExp(t.tooOld.split('{{date}}')[1].trim().slice(2)))).toBeInTheDocument()
  })

  it('shows that the list could not be loaded', () => {
    state.query = { error: new Error('Netzwerkfehler') }
    const dialog = open()

    expect(dialog.getByRole('alert')).toHaveTextContent(t.loadFailed)
  })

  it('has every text in German and English', () => {
    const keys = (value: object): string[] =>
      Object.entries(value).flatMap(([name, entry]) =>
        typeof entry === 'string' ? [name] : keys(entry as object).map((inner) => `${name}.${inner}`),
      )
    expect(keys(enSettings.cashRegisters.taxExport).sort()).toEqual(keys(t).sort())
  })
})

describe('one-month period of § 146a (4) AO (AUT-4495)', () => {
  it('ends one month later, on the last day of a shorter month', () => {
    expect(reportDeadline('2027-03-15T10:00:00.000Z')).toBe('2027-04-15')
    expect(reportDeadline('2027-01-31T10:00:00.000Z')).toBe('2027-02-28')
    expect(reportDeadline('2027-12-10T10:00:00.000Z')).toBe('2028-01-10')
  })

  it('reminds of the next period that is still running', () => {
    const report = {
      units: [{ acquiredAt: '2027-01-01T10:00:00.000Z', endedAt: null }],
      registers: [{ acquiredAt: '2027-03-01T10:00:00.000Z', endedAt: '2027-03-20T10:00:00.000Z' }],
    } as never

    expect(openDeadline(report, '2027-03-05')).toBe('2027-04-01')
    expect(openDeadline(report, '2027-04-02')).toBe('2027-04-20')
    expect(openDeadline(report, '2027-04-21')).toBeNull()
  })
})

describe('three months of the provider (AUT-4495)', () => {
  it('starts three months back, on the last day of a shorter month, and proposes a day inside', () => {
    expect(providerDataFrom('2027-05-31')).toBe('2027-02-28')
    expect(providerDataFrom('2027-02-15')).toBe('2026-11-15')
    expect(defaultExportFrom('2027-02-15')).toBe('2026-12-01')
    expect(defaultExportFrom('2027-05-31')).toBe('2027-03-01')
  })
})
