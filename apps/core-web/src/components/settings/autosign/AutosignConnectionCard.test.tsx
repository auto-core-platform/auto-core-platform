import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../../locales/de/settings.json'
import { accessForRole } from '@/access/test-access'
import type { AutosignConnection, AutosignTestResult } from '@/api/autosign-connections'
import type { AutosignConnectionContext } from '@/features/actions/autosign-connection-actions'
import { registerGermanUiForTests } from '@/test/german-ui'

import { AutosignConnectionCard } from './AutosignConnectionCard'

registerGermanUiForTests()
afterEach(cleanup)

const T = deSettings.autosign

const connection: AutosignConnection = {
  id: 'c1',
  legalEntityId: 'e1',
  legalEntityName: 'Autohaus Nord',
  siteIds: [],
  baseUrl: 'https://sign.example.at',
  apiUserId: 'acp',
  apiKeyStored: true,
  apiKeyChangedAt: '2026-12-18T09:00:00.000Z',
  enabled: false,
  enabledKinds: ['WORKSHOP_ESTIMATE'],
  defaultClientIdBySite: {},
  initiatorName: null,
  initiatorAddress: null,
  avvConfirmedAt: null,
  avvConfirmedByEmail: null,
  lastSyncAt: null,
  lastSyncOutcome: null,
  pausedAt: null,
  pausedReason: null,
  retiredAt: null,
  createdAt: '2026-12-18T08:00:00.000Z',
}

function setup(overrides: Partial<AutosignConnection> = {}, role: 'ADMIN' | 'SALES' = 'ADMIN', testResult?: AutosignTestResult) {
  const context: AutosignConnectionContext = { test: vi.fn(), confirmAvv: vi.fn(), setEnabled: vi.fn(), replaceKey: vi.fn(), retire: vi.fn() }
  render(
    <AutosignConnectionCard connection={{ ...connection, ...overrides }} access={accessForRole(role)} context={context} onOpenSetup={vi.fn()} testResult={testResult} busy={false} />,
  )
  return context
}

describe('AutosignConnectionCard', () => {
  it('WHEN the AVV is not confirmed THEN "Aktivieren" is disabled and says why in a visible line', () => {
    setup()
    const enable = screen.getByRole('button', { name: T.actions.enable })
    expect(enable).toBeDisabled()
    expect(enable).toHaveAttribute('data-action-id', 'autosign.connectionEnable')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(T.disabled.avv)
    expect(enable).toHaveAttribute('aria-describedby', screen.getByTestId('disabled-reason').id)
    expect(screen.getByText(T.avvMissing)).toBeVisible()
  })

  it('WHEN the AVV is confirmed THEN "Aktivieren" is enabled, shows no reason line and runs the action', () => {
    const context = setup({ avvConfirmedAt: '2026-12-18T09:30:00.000Z', avvConfirmedByEmail: 'admin@example.com' })
    const enable = screen.getByRole('button', { name: T.actions.enable })
    expect(enable).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    expect(screen.queryByRole('button', { name: T.actions.confirmAvv })).toBeNull()
    fireEvent.click(enable)
    expect(context.setEnabled).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }), true)
  })

  it('shows only that a key is stored, never a key value', () => {
    setup()
    expect(screen.getByText(/Schlüssel gespeichert, zuletzt geändert am/)).toBeVisible()
    expect(screen.queryByDisplayValue(/./)).toBeNull()
  })

  it('WHEN the test is connected THEN the tablets show their active marker', () => {
    setup({}, 'ADMIN', {
      status: 'CONNECTED',
      checkedAt: '2026-12-18T10:00:00.000Z',
      clients: [
        { id: 't1', name: 'Tablet Annahme 1', active: true, type: 'CLIENT' },
        { id: 't2', name: 'Tablet Lager', active: false, type: 'CLIENT' },
      ],
    })
    const result = screen.getByTestId('autosign-test-result')
    expect(within(result).getByText(T.test.connected)).toBeVisible()
    const rows = within(result).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent(`Tablet Annahme 1${T.test.active}`)
    expect(rows[1]).toHaveTextContent(`Tablet Lager${T.test.inactive}`)
  })

  it.each([
    ['CREDENTIALS_INVALID', T.test.credentialsInvalid],
    ['UNREACHABLE', T.test.unreachable],
  ] as const)('WHEN the test answers %s THEN the card says so and lists no tablets', (status, copy) => {
    setup({}, 'ADMIN', { status, checkedAt: '2026-12-18T10:00:00.000Z', clients: [] })
    expect(within(screen.getByTestId('autosign-test-result')).getByText(copy)).toBeVisible()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('offers no actions on a retired connection', () => {
    setup({ retiredAt: '2026-12-18T11:00:00.000Z' })
    expect(screen.getByText(T.status.retired)).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('hides every action from a member without the manage permission', () => {
    setup({}, 'SALES')
    expect(screen.queryByRole('button', { name: T.actions.test })).toBeNull()
    expect(screen.queryByRole('button', { name: T.actions.enable })).toBeNull()
  })
})
