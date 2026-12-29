import { cleanup, fireEvent, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { TFunction } from 'i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createWorkOrderDetailActions } from '@/features/actions/work-order-detail-actions'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { IssuePreviewButton } from './IssuePreviewButton'
import type { WorkOrderDetailActionBinding } from './WorkOrderDetailActionButton'

afterEach(cleanup)

function renderButton(role: 'SALES' | 'TECH') {
  const preview = vi.fn()
  const binding = {
    definitions: createWorkOrderDetailActions(((key: string) => key) as unknown as TFunction<'workshop'>),
    record: { id: 'wo-1', status: 'COMPLETED', invoice: { id: 'inv-1' }, invoiceStatus: 'DRAFT' },
    access: accessForRole(role),
    draft: { page: { previewDraftInvoice: preview }, pending: false },
  } as unknown as WorkOrderDetailActionBinding
  renderWithQueryClient(
    <MemoryRouter>
      <IssuePreviewButton binding={binding} disabled={false} />
    </MemoryRouter>,
  )
  return preview
}

describe('IssuePreviewButton (AUT-4065)', () => {
  it('WHEN a draft waits to be issued THEN "Vorschau" opens its preview', () => {
    const preview = renderButton('SALES')
    fireEvent.click(screen.getByRole('button', { name: 'checkoutSummary.previewDraft' }))
    expect(preview).toHaveBeenCalledOnce()
  })

  it('WHEN the member may not open invoices THEN there is no preview', () => {
    renderButton('TECH')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
