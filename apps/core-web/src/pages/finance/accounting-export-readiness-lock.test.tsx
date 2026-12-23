import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as client from '@/api/client'
import { i18n } from '@/lib/i18n'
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
const NOW = new Date('2026-12-15T12:00:00.000Z')
const CLOSE_LABEL = texts.closeMonth.action.replace('{{month}}', 'November 2026')

function renderActions(lockDate: string | null = null) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ReadinessLockActions legalEntityId="le-1" lockDate={lockDate} />
        <EntityActionConfirmHost />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const closeButton = () => screen.queryByRole('button', { name: CLOSE_LABEL })
const settingsLink = () => screen.queryByRole('link', { name: texts.lockSettingsLink })

describe('ReadinessLockActions (AUT-2891)', () => {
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
  ] as const)('WHEN %s sees the card THEN button %s, settings link %s, owner hint %s', (role, button, link, hint) => {
    accessState.role = role
    renderActions()

    expect(Boolean(closeButton())).toBe(button)
    expect(Boolean(settingsLink())).toBe(link)
    expect(Boolean(screen.queryByText(texts.askOwnerOrAdmin))).toBe(hint)
  })

  it.each([
    ['2026-10-31T00:00:00.000Z', true],
    ['2026-11-30T00:00:00.000Z', false],
    ['2026-12-10T00:00:00.000Z', false],
  ])('WHEN the lock date is %s THEN close-month is offered: %s', (lockDate, offered) => {
    renderActions(lockDate)
    expect(Boolean(closeButton())).toBe(offered)
  })

  it('WHEN the UI is English THEN the month name is English too', async () => {
    vi.setSystemTime(new Date('2027-01-15T12:00:00.000Z'))
    await i18n.changeLanguage('en')
    try {
      renderActions()
      expect(screen.getByRole('button', { name: /December 2026/ })).toBeInTheDocument()
    } finally {
      await i18n.changeLanguage('de')
    }
  })

  it('WHEN ACCOUNTING confirms THEN only the lock date of this entity is patched and the month is reported closed', async () => {
    renderActions('2026-10-31T00:00:00.000Z')

    fireEvent.click(closeButton()!)
    expect(client.fetchWithAuth).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ method: 'PATCH' }))
    fireEvent.click(await screen.findByRole('button', { name: texts.closeMonth.confirmButton }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('November 2026 ist abgeschlossen'))
    expect(client.fetchWithAuth).toHaveBeenCalledWith(
      '/api/finance/settings/lock-date?legal_entity_id=le-1',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ lock_date: '2026-11-30' }) }),
    )
  })

  it('WHEN drafts are dated in the newly locked days THEN the confirm names them and a link closes it (AUT-2894)', async () => {
    vi.mocked(client.fetchWithAuth).mockResolvedValue(
      new Response(JSON.stringify({ purchaseInvoices: 1, creditNotes: 0 }), { status: 200 }),
    )
    renderActions('2026-10-31T00:00:00.000Z')

    fireEvent.click(closeButton()!)
    const link = await screen.findByRole('link', {
      name: texts.drafts.purchaseInvoices.replace('{{count}}', '1'),
    })

    expect(client.fetchWithAuth).toHaveBeenCalledWith(
      '/api/finance/accounting-export-readiness/drafts?legalEntityId=le-1&dateTo=2026-11-30&dateFrom=2026-11-01',
    )
    expect(screen.getByRole('button', { name: texts.closeMonth.confirmButton })).toBeEnabled()
    fireEvent.click(link)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('WHEN the server refuses THEN an error is shown and nothing is reported closed', async () => {
    vi.mocked(client.fetchWithAuth).mockResolvedValue(
      new Response(JSON.stringify({ code: 'FISCAL_LOCK_DATE_CANNOT_REWIND', message: 'x' }), { status: 422 }),
    )
    renderActions()

    fireEvent.click(closeButton()!)
    fireEvent.click(await screen.findByRole('button', { name: texts.closeMonth.confirmButton }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.success).not.toHaveBeenCalled()
  })
})
