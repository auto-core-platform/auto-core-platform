import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { registerGermanUiForTests } from '@/test/german-ui'
import { EstimateCostFrame } from './EstimateCostFrame'

registerGermanUiForTests()

const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))

function estimate(overrides: Partial<WorkshopEstimate>, approvedTotal: string | null = '200.00'): WorkshopEstimate {
  return {
    versions: approvedTotal
      ? [{ id: 'v1', version: 1, status: 'APPROVED', total_gross: approvedTotal }]
      : [{ id: 'v1', version: 1, status: 'SENT', total_gross: '200.00' }],
    overrun_warning: null,
    current_total_gross: null,
    deviation_pct: null,
    deviates: false,
    ...overrides,
  } as unknown as WorkshopEstimate
}

describe('EstimateCostFrame (AUT-2719)', () => {
  beforeEach(() => {
    authRole.role = 'SALES'
  })
  afterEach(cleanup)

  it('says no estimate is approved yet and shows no numbers', () => {
    render(<EstimateCostFrame estimate={estimate({}, null)} />)
    expect(screen.getByTestId('cost-frame-none')).toHaveTextContent('Noch kein KVA freigegeben')
    expect(screen.queryByTestId('cost-frame')).not.toBeInTheDocument()
  })

  it('shows approved, current and a neutral difference below the threshold', () => {
    render(<EstimateCostFrame estimate={estimate({ current_total_gross: '210.00', deviation_pct: '5.0' })} />)
    expect(screen.getByTestId('cost-frame-approved')).toHaveTextContent('200,00')
    expect(screen.getByTestId('cost-frame-current')).toHaveTextContent('210,00')
    const diff = screen.getByTestId('cost-frame-difference')
    expect(diff).toHaveTextContent(/^\+.*10,00/)
    expect(screen.getByTestId('cost-frame')).toHaveTextContent(/\+5\s?%/)
    expect(diff).toHaveAttribute('data-tone', 'neutral')
    expect(diff).not.toHaveClass('text-warning')
    expect(screen.getByTestId('cost-frame-bar')).toHaveAttribute('data-share', '0.952')
  })

  it('styles the difference as a warning above the threshold while the customer is not told', () => {
    render(<EstimateCostFrame estimate={estimate({ current_total_gross: '270.00', deviation_pct: '35.0', deviates: true })} />)
    const diff = screen.getByTestId('cost-frame-difference')
    expect(diff).toHaveAttribute('data-tone', 'warning')
    expect(diff).toHaveClass('text-warning')
    expect(diff).toHaveTextContent('+')
    expect(screen.getByTestId('cost-frame-bar')).toHaveClass('bg-warning')
  })

  it('shows a neutral line above the threshold once the customer was told', () => {
    render(<EstimateCostFrame estimate={estimate({ current_total_gross: '270.00', deviation_pct: '35.0', deviates: false })} />)
    const diff = screen.getByTestId('cost-frame-difference')
    expect(diff).toHaveAttribute('data-tone', 'neutral')
    expect(diff).toHaveTextContent('70,00')
  })

  it('renders nothing for a role that may not manage estimates', () => {
    authRole.role = 'TECH'
    render(<EstimateCostFrame estimate={estimate({ current_total_gross: '210.00', deviation_pct: '5.0' })} />)
    expect(screen.queryByTestId('cost-frame')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cost-frame-none')).not.toBeInTheDocument()
  })
})
