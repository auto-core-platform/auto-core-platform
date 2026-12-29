import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { SignatureOptions, SignatureRequest } from '@/api/estimate-signature'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { EstimateSignatureSection } from './EstimateSignatureSection'

const state = vi.hoisted(() => ({
  role: 'ADMIN' as string,
  requests: [] as unknown[],
  options: undefined as unknown,
  optionsLoading: false,
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role as FixtureRole) }))
vi.mock('@/api/estimate-signature', () => ({
  useSignatureRequestsOfVersions: (ids: string[]) => ({
    byVersion: new Map(ids.map((id) => [id, state.requests])),
    isLoading: false,
  }),
  useSignatureOptions: () => ({ data: state.options, isLoading: state.optionsLoading }),
  useSignatureCommand: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSignatureEvidence: () => ({ data: undefined, isLoading: false }),
  fetchSigningLink: vi.fn(),
  fetchSignedDocumentUrl: vi.fn(),
}))

const OPTIONS: SignatureOptions = {
  connection: 'READY',
  tablets: [{ id: 't1', name: 'Tablet', active: true, type: 'CLIENT' }],
  tabletsUnavailable: false,
  defaultClientId: 't1',
  customerHasEmail: false,
}

function estimate(status: 'DRAFT' | 'SENT' = 'SENT'): WorkshopEstimate {
  return {
    id: 'e1',
    workshop_order_id: 'o1',
    estimate_number: 'KV-1',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: [
      {
        id: 'v1',
        version: 1,
        status,
        sent_at: status === 'SENT' ? '2026-10-10T08:05:00.000Z' : null,
        pdf_generated_at: '2026-10-10T08:05:00.000Z',
        approval: null,
      },
    ],
  } as unknown as WorkshopEstimate
}

const signed = {
  id: 'r1',
  channel: 'TABLET',
  status: 'SIGNED',
  createdAt: '2026-10-10T08:05:00.000Z',
  sentAt: '2026-10-10T08:05:00.000Z',
  signedAt: '2026-10-10T09:00:00.000Z',
  signeeName: 'Maria Muster',
  lateSignatureAt: null,
  integrityAlertAt: null,
  lastObservedAt: null,
  hasSignedDocument: true,
  remindCount: 0,
} as unknown as SignatureRequest

function renderSection(est: WorkshopEstimate | null) {
  return render(
    <MemoryRouter>
      <EstimateSignatureSection orderId='o1' orderStatus='INTAKE' isLocked={false} estimate={est} />
    </MemoryRouter>,
  )
}

describe('EstimateSignatureSection', () => {
  beforeEach(() => {
    state.role = 'ADMIN'
    state.requests = []
    state.options = OPTIONS
    state.optionsLoading = false
  })
  afterEach(cleanup)

  it('renders nothing while the estimate is only a draft', () => {
    renderSection(estimate('DRAFT'))
    expect(screen.queryByTestId('estimate-signature')).toBeNull()
  })

  it('shows the history but no actions to a role without the signature right', () => {
    state.role = 'TECH'
    state.requests = [signed]
    renderSection(estimate())
    expect(screen.getByTestId('signature-history').textContent).toContain('Verlauf (1)')
    expect(screen.queryByRole('button', { name: 'Nachweis' })).toBeNull()
  })

  it('waits for the options before it reads the action parameter', () => {
    state.optionsLoading = true
    renderSection(estimate())
    expect(screen.getByRole('button', { name: 'Am Tablet unterschreiben' })).toBeEnabled()
  })

  it('locks both signing links, not the tablet, for a customer who was never in the shop (AUT-3885)', () => {
    state.options = { ...OPTIONS, customerHasEmail: true }
    renderSection({ ...estimate(), remote_link_blocked: true })

    expect(screen.getByRole('button', { name: 'Am Tablet unterschreiben' })).toBeEnabled()
    for (const name of [/Link per E-Mail/, /Link übergeben/]) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    expect(screen.getAllByText('Kunde war nicht im Betrieb.').length).toBeGreaterThan(0)
  })
})
