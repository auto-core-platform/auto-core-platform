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

  it('offers the send actions and names why the email link is disabled', () => {
    renderSection(estimate())
    expect(screen.getByRole('button', { name: 'Am Tablet unterschreiben' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Link per E-Mail senden' })).toBeDisabled()
    expect(screen.getByText('Kunde hat keine E-Mail-Adresse').textContent).toBe('Kunde hat keine E-Mail-Adresse')
  })

  it('shows the signed status with the PDF and the evidence', () => {
    state.requests = [signed]
    renderSection(estimate())
    expect(screen.getByTestId('signature-status').textContent).toContain('Maria Muster')
    expect(screen.getByRole('button', { name: 'Unterschriebenes PDF' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Nachweis' })).toBeEnabled()
  })

  it('warns about a late signature', () => {
    state.requests = [{ ...signed, status: 'CANCELLED', lateSignatureAt: '2026-10-11T08:00:00.000Z' }]
    renderSection(estimate())
    expect(screen.getByTestId('signature-warning-late').textContent).toContain('Unterschrift zu spät eingegangen')
  })

  it('shows the history but no actions to a role without the signature right', () => {
    state.role = 'TECH'
    state.requests = [signed]
    renderSection(estimate())
    expect(screen.queryByRole('button', { name: 'Nachweis' })).toBeNull()
  })

  it('waits for the options before it reads the action parameter', () => {
    state.optionsLoading = true
    renderSection(estimate())
    expect(screen.getByRole('button', { name: 'Am Tablet unterschreiben' })).toBeEnabled()
  })
})
