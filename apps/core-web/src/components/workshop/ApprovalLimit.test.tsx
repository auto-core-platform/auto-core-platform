import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { ApprovalLimitContext, type ApprovalLimitCheck } from '@/features/workshop/approval-limit'
import { CheckoutApprovalLimitHint } from '@/pages/workshop/components/CheckoutApprovalLimitHint'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ApprovalLimitLine } from './ApprovalLimitLine'

const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authRole.role) }))

const over: ApprovalLimitCheck = { limit_cents: 30000, current_gross: '323.88', exceeded: true, covers_approval: false, source: 'INTAKE', missing_gross: '0.00' }
const within: ApprovalLimitCheck = { limit_cents: 30000, current_gross: '247.32', exceeded: false, covers_approval: true, source: 'INTAKE', missing_gross: '0.00' }
/** A KVA was sent: the limit no longer counts, but the order is not above it either. */
const sent: ApprovalLimitCheck = { ...within, covers_approval: false, source: 'INTAKE', missing_gross: '0.00' }

function Line({ check, orderStatus }: { check: ApprovalLimitCheck | null; orderStatus: string }) {
  return (
    <ApprovalLimitContext value={check}>
      <ApprovalLimitLine orderStatus={orderStatus} />
    </ApprovalLimitContext>
  )
}

const text = (testId: string) => screen.getByTestId(testId).textContent?.replace(/\s/g, ' ')

describe('intake approval limit on card and footer (AUT-3894)', () => {
  beforeEach(async () => {
    authRole.role = 'SALES'
    await registerGermanUiForTests()
  })

  it('says on card and footer that the customer must be asked once the order is over the limit', () => {
    render(
      <>
        <Line check={over} orderStatus='IN_PROGRESS' />
        <CheckoutApprovalLimitHint check={over} orderStatus='IN_PROGRESS' />
      </>,
    )
    expect(text('approval-limit-line')).toBe('Grenze € 300,00 · aktuell € 323,88 · Rückfrage nötig')
    expect(text('checkout-approval-limit-hint')).toBe('Grenze € 300,00 überschritten · Rückfrage nötig')
  })

  it('says on the card only that the order is within the limit', () => {
    render(
      <>
        <Line check={within} orderStatus='IN_PROGRESS' />
        <CheckoutApprovalLimitHint check={within} orderStatus='IN_PROGRESS' />
      </>,
    )
    expect(text('approval-limit-line')).toBe('Grenze € 300,00 · aktuell € 247,32 · innerhalb der Grenze')
    expect(screen.queryByTestId('checkout-approval-limit-hint')).not.toBeInTheDocument()
  })

  it.each([
    ['without a limit', null, 'IN_PROGRESS'],
    ['once a sent KVA replaced a limit that is not exceeded', sent, 'IN_PROGRESS'],
    ['on an invoiced order', over, 'INVOICED'],
    ['on a cancelled order', over, 'CANCELLED'],
  ])('shows nothing %s', (_name, check, status) => {
    const { container } = render(
      <>
        <Line check={check} orderStatus={status} />
        <CheckoutApprovalLimitHint check={check} orderStatus={status} />
      </>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('keeps the footer warning from a role that does not manage estimates', () => {
    authRole.role = 'TECH'
    const { container } = render(<CheckoutApprovalLimitHint check={over} orderStatus='IN_PROGRESS' />)
    expect(container).toBeEmptyDOMElement()
  })
})
