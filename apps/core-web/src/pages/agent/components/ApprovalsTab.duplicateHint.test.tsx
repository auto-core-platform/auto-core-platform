import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentProposal } from '@/api/agent-proposals'
import { ProposalDuplicateHint } from './ApprovalsTab.duplicateHint'

const candidate = (reason: string) => ({ customer_id: 'cust-1', match_reasons: [reason], display_name_initials: 'MM' })

function renderHint(previewJson: unknown, status = 'PENDING') {
  const proposal = { id: 'p-1', status, action_type: 'customer.create', preview_json: previewJson }
  render(
    <MemoryRouter>
      <ProposalDuplicateHint proposal={proposal as unknown as AgentProposal} />
    </MemoryRouter>,
  )
}

describe('ProposalDuplicateHint (AUT-2822)', () => {
  afterEach(cleanup)

  it.each(['preview', 'result'])('links the customer with the same number from the %s section', (section) => {
    renderHint({ [section]: { duplicate_candidates: [candidate('phone')] } })

    expect(screen.getByTestId('proposal-duplicate-p-1')).toHaveTextContent('MM')
    expect(screen.getByRole('link')).toHaveAttribute('href', '/customers/cust-1')
  })

  it.each([
    ['only name and postcode match', { preview: { duplicate_candidates: [candidate('name_zip')] } }, 'PENDING'],
    ['nothing matches', { preview: { duplicate_candidates: [] } }, 'PENDING'],
    ['the proposal is decided', { preview: { duplicate_candidates: [candidate('phone')] } }, 'APPROVED'],
  ])('shows nothing when %s', (_, previewJson, status) => {
    renderHint(previewJson, status)

    expect(screen.queryByTestId('proposal-duplicate-p-1')).not.toBeInTheDocument()
  })
})
