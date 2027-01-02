import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as estimateApi from '@/api/workshop-estimates'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import type { WorkshopOrder } from '@/api/types'
import * as asyncPdf from '@/lib/async-pdf'
import { OrderEstimatePanel } from '@/pages/workshop/components/OrderAdvisorPanels'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EstimateReadOnlyCard } from './EstimateReadOnlyCard'

registerGermanUiForTests()

const authRole = vi.hoisted(() => ({ role: 'ACCOUNTING' as const as 'ACCOUNTING' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))
vi.mock('@/features/workshop/use-extra-work-warning', () => ({ useExtraWorkWarning: () => undefined }))
vi.mock('@/api/workshop-estimates', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')
  return { ...actual, useWorkshopOrderEstimate: vi.fn(), useWorkshopEstimateVersion: vi.fn(() => ({ data: undefined })) }
})
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))

const estimateMock = vi.mocked(estimateApi.useWorkshopOrderEstimate)
function mockQuery(query: { data?: WorkshopEstimate | null; isError?: boolean }) {
  estimateMock.mockReturnValue({ isLoading: false, isError: false, error: null, data: null, ...query } as ReturnType<
    typeof estimateApi.useWorkshopOrderEstimate
  >)
}

const approvedEstimate = {
  estimate_number: 'KV-7',
  current_total_gross: '611.88',
  deviation_pct: '88.9',
  deviates: true,
  overrun_warning: null,
  versions: [
    { id: 'v1', version: 1, status: 'APPROVED', total_gross: '323.88', sent_at: null, valid_until: null, approval: null },
  ],
} as unknown as WorkshopEstimate

function renderCard() {
  return render(
    <MemoryRouter>
      <EstimateReadOnlyCard orderId="o1" orderStatus="COMPLETED" />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  authRole.role = 'ACCOUNTING'
  mockQuery({ data: approvedEstimate })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('read-only estimate card for accounting (AUT-3896)', () => {
  it('WHEN accounting opens the order THEN approved amount and difference are shown', () => {
    renderCard()

    const frame = screen.getByTestId('cost-frame')
    expect(frame).toHaveTextContent('323,88')
    expect(frame).toHaveTextContent('+€ 288,00')
    expect(screen.getByText('KV-7')).toBeInTheDocument()
  })

  it('shows the customer withdrawal on the approved version (AUT-4239)', () => {
    const contract = { early_start_requested: false, withdrawal_ends_at: '2027-01-16T23:00:00Z', withdrawn_at: '2027-01-04T13:30:00Z' }
    mockQuery({ data: { ...approvedEstimate, versions: [{ ...approvedEstimate.versions[0], distance_contract: contract }] } })
    renderCard()

    expect(screen.getByTestId('estimate-withdrawal-1')).toHaveTextContent('Widerrufen am 04.01.2027')
  })

  it('offers the stored PDF and no send, decision or new version button', async () => {
    const download = vi.spyOn(asyncPdf, 'downloadPdfFromGetUrl').mockResolvedValue(new Blob())
    renderCard()

    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'PDF herunterladen' }))

    expect(download).toHaveBeenCalledWith(expect.stringContaining('/estimates/v1/pdf'))
  })

  it('shows no empty card when the order has no estimate', () => {
    mockQuery({ data: null })
    const { container } = renderCard()

    expect(container).toBeEmptyDOMElement()
  })

  it('shows the load error', () => {
    mockQuery({ isError: true })
    renderCard()

    expect(screen.getByText('Kostenvoranschlag nicht verfügbar')).toBeInTheDocument()
  })

  it('is the estimate panel of the order for accounting, and nothing is read for a mechanic', () => {
    const order = { id: 'o1', status: 'COMPLETED' } as unknown as WorkshopOrder
    const panel = () =>
      render(
        <MemoryRouter>
          <OrderEstimatePanel order={order} isLocked />
        </MemoryRouter>,
      )

    panel()
    expect(screen.getByTestId('cost-frame')).toBeInTheDocument()

    cleanup()
    estimateMock.mockClear()
    authRole.role = 'TECH'
    panel()
    expect(screen.queryByTestId('cost-frame')).not.toBeInTheDocument()
    expect(estimateMock).not.toHaveBeenCalled()
  })
})
