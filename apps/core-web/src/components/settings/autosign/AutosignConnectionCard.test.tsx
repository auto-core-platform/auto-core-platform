import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../../locales/de/settings.json'
import { accessForRole } from '@/access/test-access'
import type { AutosignConnection, AutosignFailedRequest, AutosignTestResult } from '@/api/autosign-connections'
import type { AutosignConnectionContext } from '@/features/actions/autosign-connection-actions'
import { registerGermanUiForTests } from '@/test/german-ui'

import { AutosignConnectionCard } from './AutosignConnectionCard'

const failedState: { data: { data: AutosignFailedRequest[] } | undefined; error: Error | null } = { data: { data: [] }, error: null }
vi.mock('@/api/autosign-connections', () => ({
  useAutosignFailedRequests: () => ({ data: failedState.data, error: failedState.error, isLoading: false, refetch: vi.fn() }),
}))

registerGermanUiForTests()
afterEach(() => {
  cleanup()
  failedState.data = { data: [] }
  failedState.error = null
})

const T = deSettings.autosign

const failedRequest: AutosignFailedRequest = {
  id: 'r1',
  kind: 'WORKSHOP_ESTIMATE',
  channel: 'TABLET',
  siteId: 's1',
  createdAt: '2026-12-18T08:00:00.000Z',
  failedAt: '2026-12-18T09:00:00.000Z',
  errorType: 'PROVIDER_REJECTED',
  errorCode: '1004',
  attempts: 1,
}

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
  const onRetryFailed = vi.fn()
  render(
    <AutosignConnectionCard connection={{ ...connection, ...overrides }} access={accessForRole(role)} context={context} onOpenSetup={vi.fn()} onRetryFailed={onRetryFailed} testResult={testResult} busy={false} />,
  )
  return Object.assign(context, { onRetryFailed })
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
  it('WHEN the connection is paused THEN the card says so and that it resumes by itself', () => {
    setup({ pausedAt: '2026-12-18T09:00:00.000Z', pausedReason: 'UNAUTHORIZED' })
    const notice = screen.getByTestId('autosign-paused')
    expect(within(notice).getByText(T.paused.title)).toBeVisible()
    expect(notice).toHaveTextContent(T.paused.reason.UNAUTHORIZED)
    expect(notice).toHaveTextContent(T.paused.auto)
  })

  it('shows no paused notice for a running connection', () => {
    setup()
    expect(screen.queryByTestId('autosign-paused')).toBeNull()
  })

  it('WHEN nothing failed THEN the list says so', () => {
    setup()
    expect(within(screen.getByTestId('autosign-failed-requests')).getByText(T.failed.empty)).toBeVisible()
  })

  it('WHEN a request failed THEN it shows the kind, channel, reason and code, and "Erneut versuchen" runs the action', () => {
    failedState.data = { data: [failedRequest] }
    const context = setup()
    const row = screen.getByTestId('autosign-failed-row')
    expect(row).toHaveTextContent(T.failed.kind.WORKSHOP_ESTIMATE)
    expect(row).toHaveTextContent(T.failed.channel.TABLET)
    expect(row).toHaveTextContent(T.failed.reason.PROVIDER_REJECTED)
    expect(row).toHaveTextContent('1004')
    const retry = within(row).getByRole('button', { name: T.failed.retry })
    expect(retry).toHaveAttribute('data-action-id', 'autosign.failedRequestRetry')
    fireEvent.click(retry)
    expect(context.onRetryFailed).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }), expect.objectContaining({ id: 'r1' }))
  })

  it('names an unknown error type generically instead of showing the raw code name', () => {
    failedState.data = { data: [{ ...failedRequest, errorType: 'SOME_NEW_TYPE', errorCode: null }] }
    setup()
    expect(screen.getByTestId('autosign-failed-row')).toHaveTextContent(T.failed.reason.OTHER)
    expect(screen.queryByText('SOME_NEW_TYPE')).toBeNull()
  })

  it('WHEN the list cannot be loaded THEN it shows the error with a reload button', () => {
    failedState.data = undefined
    failedState.error = new Error('boom')
    setup()
    expect(within(screen.getByTestId('autosign-failed-requests')).getByRole('alert')).toBeVisible()
  })

  it('hides "Erneut versuchen" from a member without the manage permission', () => {
    failedState.data = { data: [failedRequest] }
    setup({}, 'SALES')
    expect(screen.queryByRole('button', { name: T.failed.retry })).toBeNull()
  })
})
