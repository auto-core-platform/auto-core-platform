import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { plannerSubmitReason, type PlannerSubmitReason } from '@/features/workshop/planner/usePlannerSlotChecks'
import { DISABLED_REASON_MAX_LENGTH } from '@/components/ui/disabled-reason'
import deWorkshop from '../../../../../../locales/de/workshop.json'
import enWorkshop from '../../../../../../locales/en/workshop.json'
import { PlannerSubmitButton } from './PlannerSubmitButton'

const ready: { vehicleSelected: boolean; customerId?: string; bayId: string; startAt: string; endAt: string; bayCollision: string | null } = {
  vehicleSelected: true,
  customerId: 'c1',
  bayId: 'bay-1',
  startAt: '2026-08-21T07:00:00.000Z',
  endAt: '2026-08-21T08:00:00.000Z',
  bayCollision: null,
}

describe('plannerSubmitReason', () => {
  it.each<[string, Partial<typeof ready> & { orderId?: string }, PlannerSubmitReason | null]>([
    ['everything set', {}, null],
    ['no vehicle', { vehicleSelected: false, customerId: undefined }, 'vehicle'],
    ['a vehicle without customer', { customerId: undefined }, 'noCustomer'],
    ['no bay', { bayId: '' }, 'bay'],
    ['end before start', { endAt: '2026-08-21T06:00:00.000Z' }, 'window'],
    ['end equals start', { endAt: '2026-08-21T07:00:00.000Z' }, 'window'],
    ['an empty end', { endAt: '' }, 'windowMissing'],
    ['an empty start', { startAt: '' }, 'windowMissing'],
    ['a bay collision', { bayCollision: 'WO-1' }, 'collision'],
    ['an existing order needs no vehicle', { orderId: 'o1', vehicleSelected: false, customerId: undefined }, null],
  ])('%s -> %s', (_name, patch, expected) => {
    expect(plannerSubmitReason({ ...ready, ...patch })).toBe(expected)
  })
})

describe('PlannerSubmitButton', () => {
  it('disables the button and shows the reason as visible text, wired with aria-describedby, never as title', () => {
    render(<PlannerSubmitButton id="r" label="Termin anlegen" reason="window" pending={false} onClick={vi.fn()} />)
    const button = screen.getByRole('button', { name: 'Termin anlegen' })
    expect(button).toBeDisabled()
    expect(button).not.toHaveAttribute('title')
    expect(button).toHaveAttribute('aria-describedby', 'r')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Ende muss nach dem Beginn liegen')
  })

  it('enables the button without a reason line and submits', () => {
    const onClick = vi.fn()
    render(<PlannerSubmitButton id="r" label="Termin anlegen" reason={null} pending={false} onClick={onClick} />)
    fireEvent.click(screen.getByRole('button', { name: 'Termin anlegen' }))
    expect(onClick).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('disables while pending without inventing a reason line', () => {
    render(<PlannerSubmitButton id="r" label="Termin anlegen" reason={null} pending onClick={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Termin anlegen' })).toBeDisabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('keeps every planner, loaner and order-times reason to one short line in DE and EN', () => {
    for (const locale of [deWorkshop, enWorkshop]) {
      const reasons = [
        ...Object.values(locale.planner.createSheet.reason),
        locale.orderLoaner.reason.select,
        locale.orderHeader.times.invalid,
        locale.orderHeader.times.reasonFormat,
        locale.orderHeader.times.reasonLater,
      ]
      for (const text of reasons) expect(text.length).toBeLessThanOrEqual(DISABLED_REASON_MAX_LENGTH)
    }
  })
})
