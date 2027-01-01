import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as client from '@/api/client'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { registerGermanUiForTests } from '@/test/german-ui'
import deFinance from '../../../../../locales/de/finance.json'
import { ReadinessLockActions } from './accounting-export-readiness-lock'

registerGermanUiForTests()

vi.mock('@/api/client')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const accessState: { role: FixtureRole } = { role: 'ACCOUNTING' }
const access = new Map<FixtureRole, ReturnType<typeof accessForRole>>()
vi.mock('@/access/use-access', () => ({
  useAccess: () => {
    if (!access.has(accessState.role)) access.set(accessState.role, accessForRole(accessState.role))
    return access.get(accessState.role)
  },
}))

const texts = deFinance.accountingExportReadiness
const monthEnd = texts.monthEnd
const NOW = new Date('2026-12-15T12:00:00.000Z')

type Props = Partial<Parameters<typeof ReadinessLockActions>[0]>

function renderActions(props: Props = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ReadinessLockActions legalEntityId="le-1" lockDate={null} closingDate={null} shownState="open" {...props} />
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const OCTOBER_LOCKED = '2026-10-31T00:00:00.000Z'
const NOVEMBER_LOCKED = '2026-11-30T00:00:00.000Z'
const stepButtons = () => screen.queryAllByRole('button').map((button) => button.textContent)
const clickStep = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const confirmDialog = () => screen.findByRole('alertdialog')
const settingsLink = () => screen.queryByRole('link', { name: texts.lockSettingsLink })
const patches = () =>
  vi
    .mocked(client.fetchWithAuth)
    .mock.calls.filter(([, init]) => init?.method === 'PATCH')
    .map(([url, init]) => [url, JSON.parse(String(init?.body))])

describe('ReadinessLockActions (AUT-2891, AUT-4901)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true })
    accessState.role = 'ACCOUNTING'
    vi.mocked(client.fetchWithAuth).mockImplementation(async () => new Response('{}', { status: 200 }))
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it.each([
    ['ACCOUNTING', true, false, false],
    ['ADMIN', true, true, false],
    ['OWNER', true, true, false],
    ['SALES', false, false, true],
    ['DEMO', false, false, true],
  ] as const)('WHEN %s sees the card THEN buttons %s, settings link %s, hint who can %s', (role, buttons, link, hint) => {
    accessState.role = role
    renderActions({ closingDate: '2026-10-31' })

    expect(stepButtons()).toEqual(buttons ? [monthEnd.begin.action, monthEnd.lock.action, monthEnd.reopen.action] : [])
    expect(Boolean(settingsLink())).toBe(link)
    expect(Boolean(screen.queryByText(texts.askOwnerOrAdmin))).toBe(hint)
  })

  it.each([
    ['open', OCTOBER_LOCKED, null, 'open', ['Abschluss beginnen', 'Endgültig sperren'], 'November 2026'],
    ['in closing', OCTOBER_LOCKED, '2026-11-30', 'inClosing', ['Endgültig sperren', 'Für alle wieder öffnen'], 'November 2026'],
    ['locked', NOVEMBER_LOCKED, null, 'locked', [], null],
    ['locked, later days in closing', NOVEMBER_LOCKED, '2026-12-10', 'locked', ['Für alle wieder öffnen'], null],
  ] as const)('WHEN the month is %s THEN exactly its next steps are offered', (_case, lockDate, closingDate, shownState, buttons, month) => {
    renderActions({ lockDate, closingDate, shownState })

    expect(stepButtons()).toEqual(buttons)
    expect(screen.queryByTestId('month-end-state')?.textContent ?? null).toBe(month)
  })

  it('WHEN another period is chosen on the page THEN the state of the month of the buttons is named, too, also without buttons', () => {
    accessState.role = 'SALES'
    renderActions({ lockDate: OCTOBER_LOCKED, closingDate: '2026-11-30', shownState: 'locked' })

    expect(screen.getByTestId('month-end-state')).toHaveTextContent('November 2026: Im Abschluss')
    expect(stepButtons()).toEqual([])
  })

  it('WHEN the closing begins THEN the dialog says who books where and only the closing date of this company is set', async () => {
    vi.setSystemTime(new Date('2027-01-04T12:00:00.000Z'))
    renderActions()

    clickStep('Abschluss beginnen')
    expect(await confirmDialog()).toHaveTextContent(
      'Ab jetzt bucht nur noch die Buchhaltung in den Dezember. Alle anderen buchen in den Jänner.',
    )
    expect(patches()).toEqual([])
    clickStep('Abschluss beginnen')

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Dezember 2026 ist im Abschluss'))
    expect(patches()).toEqual([['/api/finance/settings/closing-date?legal_entity_id=le-1', { closing_date: '2026-12-31' }]])
  })

  it('WHEN a month is opened again THEN a reason is needed and sent', async () => {
    renderActions({ lockDate: '2026-09-30T00:00:00.000Z', closingDate: '2026-11-30', shownState: 'inClosing' })

    clickStep('Für alle wieder öffnen')
    expect(await confirmDialog()).toHaveTextContent('Oktober 2026 – November 2026')
    const confirm = screen.getByRole('button', { name: monthEnd.reopen.confirmButton })
    expect(confirm).toBeDisabled()
    await waitFor(() => expect(confirm).toHaveAccessibleDescription(monthEnd.reopen.reasonMissing))

    fireEvent.change(screen.getByLabelText(monthEnd.reopen.reason), { target: { value: ' Rechnung fehlt ' } })
    expect(screen.queryByText(monthEnd.reopen.reasonMissing)).not.toBeInTheDocument()
    fireEvent.click(confirm)

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Wieder offen: Oktober 2026 – November 2026'))
    expect(patches()).toEqual([
      ['/api/finance/settings/closing-date?legal_entity_id=le-1', { closing_date: null, reason: 'Rechnung fehlt' }],
    ])
  })

  it('WHEN the UI is English THEN the month name is English too', async () => {
    vi.setSystemTime(new Date('2027-01-15T12:00:00.000Z'))
    await changeUiLanguage('en')
    await ensureNamespaceLoaded('finance')
    try {
      renderActions()
      expect(screen.getByTestId('month-end-state')).toHaveTextContent('December 2026')
      clickStep('Begin closing')
      expect(await confirmDialog()).toHaveTextContent(
        'From now on only accounting books into December. Everyone else books into January.',
      )
      // The dialog lives outside this render: an open one would meet the next test.
      clickStep('Cancel')
    } finally {
      await changeUiLanguage('de')
    }
  })

  it.each([
    ['without the closing step', null, 'open'],
    ['after the closing', '2026-11-30', 'inClosing'],
  ] as const)('WHEN ACCOUNTING locks for good %s THEN only the lock date of this company is set', async (_case, closingDate, shownState) => {
    renderActions({ lockDate: OCTOBER_LOCKED, closingDate, shownState })

    clickStep('Endgültig sperren')
    expect(await confirmDialog()).toHaveTextContent('Sperrt alle Buchungen bis 30.11.2026.')
    expect(patches()).toEqual([])
    clickStep('Endgültig sperren')

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('November 2026 ist gesperrt'))
    expect(patches()).toEqual([['/api/finance/settings/lock-date?legal_entity_id=le-1', { lock_date: '2026-11-30' }]])
  })

  it('WHEN drafts are dated in the newly locked days THEN the confirm names them and a link closes it (AUT-2894)', async () => {
    vi.mocked(client.fetchWithAuth).mockResolvedValue(
      new Response(JSON.stringify({ purchaseInvoices: 1, creditNotes: 0 }), { status: 200 }),
    )
    renderActions({ lockDate: OCTOBER_LOCKED })

    clickStep('Endgültig sperren')
    const link = await screen.findByRole('link', {
      name: texts.drafts.purchaseInvoices.replace('{{count}}', '1'),
    })

    expect(client.fetchWithAuth).toHaveBeenCalledWith(
      '/api/finance/accounting-export-readiness/drafts?legalEntityId=le-1&dateTo=2026-11-30&dateFrom=2026-11-01',
    )
    expect(screen.getByRole('button', { name: monthEnd.lock.action })).toBeEnabled()
    fireEvent.click(link)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it.each([
    ['begin', 'Abschluss beginnen'],
    ['lock', 'Endgültig sperren'],
  ])('WHEN the server refuses to %s THEN an error is shown and nothing is reported as done', async (_case, step) => {
    vi.mocked(client.fetchWithAuth).mockResolvedValue(
      new Response(JSON.stringify({ code: 'FISCAL_LOCK_DATE_CANNOT_REWIND', message: 'x' }), { status: 422 }),
    )
    renderActions()

    clickStep(step)
    await confirmDialog()
    clickStep(step)

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.success).not.toHaveBeenCalled()
  })
})
