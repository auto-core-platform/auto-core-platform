import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import { WorkshopOrderBlockerCell } from './WorkshopOrderBlockerCell'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>
const REASONS = [
  ['CHECK_IN_OPEN', 'nextStep.checkInOpen'],
  ['AWAITING_APPROVAL', 'nextStep.awaitingApproval'],
  ['OVER_APPROVAL', 'orders.list.blocker.overApproval'],
  ['WAITING_PARTS', 'orders.list.blocker.waitingParts'],
  ['WAITING_CUSTOMER', 'orders.list.blocker.waitingCustomer'],
  ['PARTS_MISSING', 'nextStep.partsMissing'],
  ['PARTS_TO_PICK', 'nextStep.partsToPick'],
  ['READY_FOR_BILLING', 'nextStep.readyForBilling'],
  ['PICKUP_OVERDUE', 'orders.list.blocker.pickupOverdue'],
  ['NO_MECHANIC', 'orders.list.blocker.noMechanic'],
  ['NO_TASKS', 'nextStep.noTasks'],
  ['WORK_RUNNING', 'nextStep.workRunning'],
  ['WAITING_FOR_ARRIVAL', 'nextStep.waitingForArrival'],
  ['WAITING_TO_START', 'nextStep.waitingToStart'],
] as const

describe('WorkshopOrderBlockerCell (AUT-4022)', () => {
  it.each(REASONS)('WHEN the reason is %s THEN its text and duration show', (kind, key) => {
    render(<WorkshopOrderBlockerCell blocker={{ kind, since: new Date(Date.now() - 3 * 3_600_000).toISOString() }} t={t} />)
    expect(screen.getByTestId('workshop-order-blocker')).toHaveTextContent(`${key} orders.list.since.hours`)
  })

  it('WHEN the appointment is still ahead THEN the reason shows without a duration', () => {
    render(<WorkshopOrderBlockerCell blocker={{ kind: 'WAITING_FOR_ARRIVAL', since: null }} t={t} />)
    expect(screen.getByTestId('workshop-order-blocker').textContent).toBe('nextStep.waitingForArrival')
  })
})
