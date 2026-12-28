import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import * as estimateApi from '@/api/workshop-estimates'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { ChangeEstimateDecisionDialog } from './ChangeEstimateDecisionDialog'
import { RevokedDecisions } from './RevokedDecisions'

vi.mock('@/api/workshop-estimates', async (importOriginal) => ({
  ...(await importOriginal<typeof estimateApi>()),
  useRevokeWorkshopEstimateDecision: vi.fn(),
}))

const mutateAsync = vi.fn()

function versionWith(channel: string, decision = 'APPROVED'): WorkshopEstimateVersionSummary {
  return {
    id: 'v1',
    version: 1,
    approval: { id: 'ap-1', channel, decision, decided_at: '2026-10-10T08:00:00.000Z' },
  } as WorkshopEstimateVersionSummary
}

function renderDialog(version: WorkshopEstimateVersionSummary, onClose = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChangeEstimateDecisionDialog orderId="order-1" version={version} onClose={onClose} />
    </QueryClientProvider>,
  )
  return onClose
}

const submit = () => screen.getByRole('button', { name: 'Zurücknehmen' })
const reason = () => screen.getByLabelText('Grund (Pflicht)')

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

beforeEach(() => {
  mutateAsync.mockReset().mockResolvedValue({})
  vi.mocked(estimateApi.useRevokeWorkshopEstimateDecision).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof estimateApi.useRevokeWorkshopEstimateDecision>)
})

afterEach(cleanup)

describe('ChangeEstimateDecisionDialog (AUT-3892)', () => {
  it('needs a reason, then withdraws the shown decision and closes', async () => {
    const onClose = renderDialog(versionWith('PHONE'))
    expect(submit()).toHaveProperty('disabled', true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Grund eingeben')

    fireEvent.change(reason(), { target: { value: '   ' } })
    expect(submit()).toHaveProperty('disabled', true)
    fireEvent.change(reason(), { target: { value: ' Falsch erfasst ' } })
    fireEvent.click(submit())

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mutateAsync).toHaveBeenCalledWith({
      orderId: 'order-1',
      versionId: 'v1',
      body: { approval_id: 'ap-1', reason: 'Falsch erfasst', revoked_by_customer: false },
    })
  })

  it.each(['LINK', 'AUTOSIGN'])('needs "Widerruf durch Kunde" for an approval over %s', async (channel) => {
    renderDialog(versionWith(channel))
    fireEvent.change(reason(), { target: { value: 'Kunde rief an' } })
    expect(submit()).toHaveProperty('disabled', true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('„Widerruf durch Kunde“ ankreuzen')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Widerruf durch Kunde' }))
    fireEvent.click(submit())

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].body.revoked_by_customer).toBe(true)
  })

  it('lets a link decline be changed with a reason only', () => {
    renderDialog(versionWith('LINK', 'DECLINED'))
    fireEvent.change(reason(), { target: { value: 'Sagt doch zu' } })
    expect(submit()).toHaveProperty('disabled', false)
  })

  it('stays open and says that someone else changed the decision', async () => {
    mutateAsync.mockRejectedValue(
      Object.assign(new Error('x'), { response: { data: { code: 'ESTIMATE_DECISION_CHANGED' } } }),
    )
    const onClose = renderDialog(versionWith('PHONE'))
    fireEvent.change(reason(), { target: { value: 'Falsch erfasst' } })
    fireEvent.click(submit())

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('von jemand anderem geändert'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('reads in English', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('workshop')
    renderDialog(versionWith('LINK'))
    expect(screen.getByRole('heading').textContent).toBe('Change decision · Version 1')
    expect(screen.getByRole('checkbox', { name: 'Withdrawn by customer' }).getAttribute('aria-required')).toBe('true')
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Enter a reason')
    await i18n.changeLanguage('de')
  })
})

describe('RevokedDecisions (AUT-3892)', () => {
  it('keeps the old decision with person, time and reason', () => {
    render(
      <RevokedDecisions
        approvals={[
          {
            id: 'ap-1',
            channel: 'PHONE',
            decision: 'DECLINED',
            decided_at: '2026-10-10T08:00:00.000Z',
            revoked_at: '2026-10-10T09:00:00.000Z',
            revoked_by_name: 'Sam Berater',
            revoke_reason: 'Kunde sagt doch zu',
            revoked_by_customer: true,
          },
        ]}
      />,
    )
    const history = screen.getByTestId('estimate-revoked-decisions')
    expect(history.textContent).toMatch(/Zurückgenommen am .*10\.10\.2026.* von Sam Berater: Kunde sagt doch zu · Widerruf durch Kunde/)
    expect(history.querySelector('s')?.textContent).toBeTruthy()
  })
})
