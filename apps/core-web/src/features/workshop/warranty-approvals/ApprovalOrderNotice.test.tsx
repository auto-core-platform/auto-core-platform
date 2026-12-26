import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { WarrantyApproval } from '@/api/types'
import { useActionAccess } from '@/features/actions/use-action-access'
import { deWorkshop } from '@/test/de-workshop'
import { approvalFixture, jsonResponse, orderFixture, renderWithApp } from './approval.testUtils'
import { ApprovalOrderNotice } from './ApprovalOrderNotice'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: vi.fn() }))

const fetchMock = vi.mocked(fetchWithAuth)

function render(approvals: WarrantyApproval[]) {
  fetchMock.mockResolvedValue(jsonResponse({ data: approvals }))
  return renderWithApp(<ApprovalOrderNotice order={orderFixture} />)
}

describe('ApprovalOrderNotice (AUT-4582)', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.mocked(useActionAccess).mockReturnValue(accessForRole('SALES'))
  })
  afterEach(cleanup)

  it('names the amount above the maximum and who pays the rest before billing', async () => {
    render([
      approvalFixture({
        hints: ['OVER_MAXIMUM'],
        proposal: {
          workNet: '3400.00',
          manufacturerNet: '1676.47',
          manufacturerPartsNet: '1235.29',
          manufacturerLaborNet: '441.18',
          restNet: '1723.53',
          overMaximumNet: '400.00',
        },
      }),
    ])

    const notice = await screen.findByTestId('approval-order-notice')
    expect(notice).toHaveTextContent(/400,00.*über dem Höchstbetrag/)
    expect(notice).toHaveTextContent(/1\.723,53/)
    expect(screen.getByRole('link', { name: deWorkshop.warranty.approval.open })).toHaveAttribute(
      'href',
      '/workshop/orders/order-1/garantie-kulanz',
    )
  })

  it('shows an expired approval and work without an answer', async () => {
    render([
      approvalFixture({ hints: ['EXPIRED'] }),
      approvalFixture({ id: 'request-2', status: 'ASKED', proposal: null, hints: ['WORK_STARTED_WITHOUT_ANSWER'] }),
    ])

    const notice = await screen.findByTestId('approval-order-notice')
    expect(notice).toHaveTextContent('Zusage seit 31.10.2026 abgelaufen')
    expect(notice).toHaveTextContent(deWorkshop.warranty.approval.hint.WORK_STARTED_WITHOUT_ANSWER)
  })

  it('shows nothing for replaced requests', async () => {
    render([approvalFixture({ superseded: true })])

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByTestId('approval-order-notice')).not.toBeInTheDocument()
  })

  it('reads nothing for a mechanic', () => {
    vi.mocked(useActionAccess).mockReturnValue(accessForRole('TECH'))
    render([approvalFixture()])

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
