import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { EstimatePreviewDialog } from './EstimatePreviewDialog'

vi.mock('@/api/workshop-estimates', () => ({ fetchWorkshopEstimatePreview: vi.fn(() => new Promise(() => {})) }))

const VERSION = { id: 'v1', version: 1, status: 'DRAFT' } as WorkshopEstimateVersionSummary

function preview(blockers?: Parameters<typeof EstimatePreviewDialog>[0]['blockers']) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <EstimatePreviewDialog version={VERSION} blockers={blockers} onClose={() => {}} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

describe('EstimatePreviewDialog (AUT-4774)', () => {
  afterEach(cleanup)

  it('says above the document that the draft is not ready to send, and why', () => {
    preview([{ code: 'ZERO_UNIT_PRICE', source_line_id: 'l1', item_no: 'L1', description: 'Bremsentest' }])
    const note = screen.getByTestId('estimate-preview-send-blockers')
    expect(note).toHaveTextContent('Noch nicht versandbereit')
    expect(note).toHaveTextContent('Preis fehlt: Bremsentest')
    expect(note.compareDocumentPosition(screen.getByTestId('estimate-preview-loading'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('shows no note for a draft that is ready', () => {
    preview([])
    expect(screen.queryByTestId('estimate-preview-send-blockers')).toBeNull()
  })
})
