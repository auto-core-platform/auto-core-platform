import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentProposal } from '@/api/agent-proposals'
import { accessForRole } from '@/access/test-access'
import { useActionAccess } from '@/features/actions/use-action-access'
import { ProposalCard } from './ApprovalsTab.proposalCard'

vi.mock('@/features/actions/use-action-access', () => ({
  useActionAccess: vi.fn(),
}))
// An expired card brings its own "submit again" mutation.
vi.mock('@/api/agent-proposals', () => ({
  useResubmitAgentProposal: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const proposal = (overrides: Record<string, unknown>): AgentProposal =>
  ({
    id: 'prop-1',
    tenant_id: 'tenant-1',
    trace_id: '11111111-1111-1111-1111-111111111111',
    action_type: 'customer.update',
    tier: 'PROPOSE',
    status: 'PENDING',
    created_by_agent: null,
    payload_json: {},
    effective_summary: { target_type: null, target_id: null, amount_eur: null },
    workshop_order_summary: null,
    subject_context: null,
    preview_json: null,
    decided_by: null,
    decided_by_name: null,
    decided_by_email: null,
    decided_at: null,
    reason: null,
    reason_code: null,
    expires_at: '2026-10-11T12:00:00.000Z',
    created_at: '2026-10-04T12:00:00.000Z',
    updated_at: '2026-10-04T12:00:00.000Z',
    ...overrides,
  }) as unknown as AgentProposal

const noContext = {
  customer: null,
  holder: null,
  vehicle: null,
  order: null,
  invoice: null,
  bay_name: null,
  customer_current: null,
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

function renderCard(value: AgentProposal) {
  vi.mocked(useActionAccess).mockReturnValue(accessForRole('OWNER'))
  render(
    <MemoryRouter>
      <ProposalCard
        proposal={value}
        isExpanded={false}
        isActionPending={false}
        onExpandedChange={vi.fn()}
        onApprove={vi.fn()}
        onReject={vi.fn()} onComplete={vi.fn()}
      />
    </MemoryRouter>,
  )
  return within(screen.getByTestId(`proposal-card-${value.id}`))
}

describe('ProposalCard subject (AUT-2790)', () => {
  afterEach(cleanup)

  it('names the customer and shows each changed field as old → new with the reason', () => {
    const view = renderCard(
      proposal({
        action_type: 'customer.update',
        payload_json: {
          customer_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          reason: 'Kunde hat am Telefon neue Nummer genannt',
          changes: { phone: '+43 660 1112233' },
        },
        preview_json: {
          would_change: [{ entity: 'Customer', op: 'update', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }],
          result: { diff: [{ field: 'phone', before_masked: '+43 ***', after_masked: '+43 ***' }] },
        },
        subject_context: {
          ...noContext,
          customer: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: 'Stefan Pichler' },
          customer_current: { phone: '+43 660 1234567' },
        },
      }),
    )
    expect(view.getByTestId('subject-link-customer-prop-1')).toHaveTextContent('Stefan Pichler')
    expect(view.getByTestId('subject-link-customer-prop-1')).toHaveAttribute(
      'href',
      '/customers/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    )
    expect(view.getByTestId('subject-change-phone-prop-1')).toHaveTextContent(
      'Telefon: +43 660 1234567 → +43 660 1112233',
    )
    expect(view.getByTestId('subject-reason-prop-1')).toHaveTextContent(
      'Grund: Kunde hat am Telefon neue Nummer genannt',
    )
    expect(view.queryByTestId('change-preview-prop-1')).toBeNull()
  })

  it.each(['APPROVED', 'EXECUTED', 'REJECTED', 'EXPIRED'])(
    'AUT-2790: a %s customer change shows the new value without an x → x pair',
    (status) => {
      const view = renderCard(
        proposal({
          status,
          action_type: 'customer.update',
          payload_json: { customer_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', changes: { phone: '+43 660 1112233' } },
          subject_context: {
            ...noContext,
            customer: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: 'Stefan Pichler' },
            customer_current: { phone: '+43 660 1112233' },
          },
        }),
      )
      const row = view.getByTestId('subject-change-phone-prop-1')
      expect(row).toHaveTextContent('Telefon: +43 660 1112233')
      expect(row).not.toHaveTextContent('→')
    },
  )

  it('shows name, address and e-mail of a new customer', () => {
    const view = renderCard(
      proposal({
        action_type: 'customer.create',
        payload_json: {
          fields: {
            first_name: 'Maria',
            last_name: 'Muster',
            email: 'maria@example.test',
            address: { street: 'Ring 1', city: 'Wien' },
          },
        },
      }),
    )
    expect(view.getByTestId('subject-change-first_name-prop-1')).toHaveTextContent('Vorname: Maria')
    expect(view.getByTestId('subject-change-address.city-prop-1')).toHaveTextContent('Ort: Wien')
  })

  it('shows the holder by name once and no UUID on a new vehicle', () => {
    const holderId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const view = renderCard(
      proposal({
        action_type: 'vehicle.create',
        payload_json: { fields: { make: 'Audi', model: 'A4', owner_customer_id: holderId } },
        preview_json: {
          would_change: [
            { entity: 'Vehicle', op: 'create', id: '' },
            { entity: 'Vehicle', op: 'create', id: '' },
          ],
          result: { diff: [{ field: 'owner_customer_id', before: null, after: holderId }] },
        },
        subject_context: { ...noContext, holder: { id: holderId, label: 'Stefan Pichler' } },
      }),
    )
    expect(view.getAllByText(/Stefan Pichler/)).toHaveLength(1)
    expect(view.getByTestId('subject-change-owner_customer_id-prop-1')).toHaveTextContent('Halter: Stefan Pichler')
    expect(screen.getByTestId('proposal-card-prop-1').textContent).not.toMatch(UUID)
  })

  it('names the vehicle of a mileage change', () => {
    const view = renderCard(
      proposal({
        action_type: 'vehicle.update',
        payload_json: { vehicle_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', changes: { mileage_km: 120500 } },
        preview_json: {
          would_change: [{ entity: 'Vehicle', op: 'update', id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }],
          result: { diff: [{ field: 'mileage_km', before: '118000', after: '120500' }] },
        },
        subject_context: {
          ...noContext,
          vehicle: { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', label: 'Audi A4 · W 123 AB' },
        },
      }),
    )
    expect(view.getByTestId('subject-link-vehicle-prop-1')).toHaveTextContent('Audi A4 · W 123 AB')
    expect(view.getByTestId('subject-change-mileage_km-prop-1')).toHaveTextContent('118.000 km → 120.500 km')
  })

  it('shows vehicle, title and text of a vehicle notice', () => {
    const view = renderCard(
      proposal({
        action_type: 'vehicle_notice.create',
        payload_json: { vehicle_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', type: 'WARNING', title: 'Bremse prüfen', body: 'Quietscht vorn links' },
        subject_context: {
          ...noContext,
          vehicle: { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', label: 'Audi A4 · W 123 AB' },
        },
      }),
    )
    expect(view.getByTestId('subject-link-vehicle-prop-1')).toHaveTextContent('Audi A4 · W 123 AB')
    expect(view.getByTestId('subject-fact-title-prop-1')).toHaveTextContent('Titel: Bremse prüfen')
    expect(view.getByTestId('subject-fact-body-prop-1')).toHaveTextContent('Text: Quietscht vorn links')
  })

  it('shows customer, plate, day, time, bay and reason of a booking package', () => {
    const view = renderCard(
      proposal({
        action_type: 'workshop.booking_package',
        payload_json: {
          customer_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          vehicle_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          bay_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          scheduled_start_at: '2026-12-21T08:00:00.000Z',
          scheduled_end_at: '2026-12-21T10:00:00.000Z',
          reported_issue: 'Ölwechsel',
        },
        subject_context: {
          ...noContext,
          customer: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: 'Stefan Pichler' },
          vehicle: { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', label: 'Audi A4 · W 123 AB' },
          bay_name: 'Bühne 2',
        },
      }),
    )
    expect(view.getByTestId('subject-link-customer-prop-1')).toHaveTextContent('Stefan Pichler')
    expect(view.getByTestId('subject-link-vehicle-prop-1')).toHaveTextContent('W 123 AB')
    expect(view.getByTestId('subject-fact-when-prop-1')).toHaveTextContent(/21\.12\..*09:00–11:00/)
    expect(view.getByTestId('subject-fact-bay-prop-1')).toHaveTextContent('Bühne 2')
    expect(view.getByTestId('subject-fact-issue-prop-1')).toHaveTextContent('Ölwechsel')
  })

  it('shows order, recipient and gross sum of an invoice draft', () => {
    const view = renderCard(
      proposal({
        action_type: 'invoice.create_draft_from_workshop_order',
        payload_json: { workshop_order_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
        preview_json: {
          preview: {
            recipient: { customer_id: 'x', name: 'Stefan Pichler' },
            totals: { net: '167.10', vat: '33.42', gross: '200.52' },
          },
        },
        subject_context: {
          ...noContext,
          order: { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', label: 'WO-2026-0001' },
        },
      }),
    )
    expect(view.getByTestId('subject-link-order-prop-1')).toHaveTextContent('WO-2026-0001')
    expect(view.getByTestId('subject-fact-recipient-prop-1')).toHaveTextContent('Empfänger: Stefan Pichler')
    expect(view.getByTestId('subject-fact-sum-prop-1')).toHaveTextContent(/Summe brutto:.*200,52/)
  })

  it('names customer, invoice, discount and reason of a refund proposal', () => {
    const view = renderCard(
      proposal({
        action_type: 'credit_note.create',
        payload_json: { invoice_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', percent: 10, reason: 'Kulanz' },
        subject_context: {
          ...noContext,
          invoice: { id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', label: 'RE-2026-0042' },
        },
      }),
    )
    expect(view.getByTestId('subject-link-invoice-prop-1')).toHaveTextContent('RE-2026-0042')
    expect(view.getByTestId('subject-fact-percent-prop-1')).toHaveTextContent(/Rabatt:.*10/)
    expect(view.getByTestId('subject-reason-prop-1')).toHaveTextContent('Grund: Kulanz')
  })

  it('shows no subject block when nothing could be resolved', () => {
    renderCard(proposal({ action_type: 'tax_rate.update', payload_json: { rate: 20 } }))
    expect(screen.queryByTestId('subject-prop-1')).toBeNull()
  })
})
