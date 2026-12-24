import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { CreditNoteRequest } from '@/api/credit-note-requests'
import deFinance from '../../../../../locales/de/finance.json'
import { CreditNoteRequestsCard } from './CreditNoteRequestsCard'

const request: CreditNoteRequest = {
  id: 'request-1',
  invoiceId: 'invoice-1',
  invoiceNumber: 'RE-1',
  customerName: 'Erika Muster',
  status: 'CONVERTED',
  mode: 'FULL',
  reason: 'Wrong price',
  amountsAreGross: false,
  lines: [],
  totalGross: '120.00',
  requestedByName: null,
  requestedAt: '2026-03-10T09:00:00.000Z',
  rejectionReason: null,
  creditNoteId: 'credit-1',
  creditNoteStatus: 'REVERSED',
  creditNumber: 'GS-1',
}

const status = deFinance.creditNotes.requests.status

describe('CreditNoteRequestsCard', () => {
  it('shows a reversed credit note as reversed, not as a draft (AUT-2954)', () => {
    render(
      <MemoryRouter>
        <CreditNoteRequestsCard requests={[request]} />
      </MemoryRouter>,
    )

    expect(screen.getByText(status.reversed)).toBeInTheDocument()
    expect(screen.queryByText(status.draft)).not.toBeInTheDocument()
  })
})
