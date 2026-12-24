import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Customer } from '@/api/types'
import { useSalesOrderCreateBlock } from './useSalesOrderCreateBlock'

const session = vi.hoisted(() => ({ activeRole: 'OWNER' }))

vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: session }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const customer = (block_level: string, id = 'cust-1') => ({ id, block_level }) as Customer

type Override = ReturnType<typeof useSalesOrderCreateBlock>['override']

function render(role: string, initial: Customer | null) {
  session.activeRole = role
  return renderHook(({ value }) => useSalesOrderCreateBlock(value), { initialProps: { value: initial } })
}

describe('useSalesOrderCreateBlock (AUT-3361)', () => {
  it('WHEN nothing or an invoicing block is selected THEN the draft is not held', () => {
    const { result, rerender } = render('ADMIN', null)
    expect(result.current.isHeld()).toBe(false)
    expect(result.current.reason).toBeNull()

    rerender({ value: customer('INVOICING') })
    expect(result.current.isHeld()).toBe(false)
    expect(result.current.release()).toBe(true)
    expect(result.current.overridePayload()).toBeUndefined()
  })

  it('WHEN a non-owner picks a fully blocked customer THEN the draft stays held', () => {
    const { result } = render('ADMIN', customer('ALL'))
    expect(result.current.isHeld()).toBe(true)
    expect(result.current.reason).toBe('orders.block.noNewOrder')
    expect(result.current.release()).toBe(false)
    expect(result.current.isHeld()).toBe(true)
  })

  it('WHEN an owner gives a reason THEN release sends it, and the next customer starts without it', () => {
    const { result, rerender } = render('OWNER', customer('ALL'))
    expect(result.current.reason).toBe('orders.block.overrideNeeded')

    act(() => {
      result.current.override.setOverrideEnabled(true)
      result.current.override.setOverrideReason(' Kulanz ')
    })
    act(() => {
      expect(result.current.release()).toBe(true)
    })
    expect(result.current.isHeld()).toBe(false)
    expect(result.current.overridePayload()).toEqual({ overrideCustomerBlock: true, blockOverrideReason: 'Kulanz' })

    act(() => result.current.reset())
    rerender({ value: customer('ALL', 'cust-2') })
    expect(result.current.isHeld()).toBe(true)
    expect(result.current.overridePayload()).toBeUndefined()
  })

  it.each([
    ['unticks the override', (override: Override) => override.setOverrideEnabled(false)],
    ['edits the reason', (override: Override) => override.setOverrideReason('Kulanz B')],
  ])('WHEN the owner %s after a release THEN the draft is held again', (_name, change) => {
    const { result } = render('OWNER', customer('ALL'))
    act(() => {
      result.current.override.setOverrideEnabled(true)
      result.current.override.setOverrideReason('Kulanz A')
    })
    act(() => {
      result.current.release()
    })

    act(() => change(result.current.override))

    expect(result.current.isHeld()).toBe(true)
    expect(result.current.overridePayload()).toBeUndefined()
  })

  it('WHEN "Done" ends THEN hold() takes the release back', () => {
    const { result } = render('OWNER', customer('ALL'))
    act(() => {
      result.current.override.setOverrideEnabled(true)
      result.current.override.setOverrideReason('Kulanz')
    })
    act(() => {
      result.current.release()
      result.current.hold()
    })

    expect(result.current.isHeld()).toBe(true)
    expect(result.current.overridePayload()).toBeUndefined()
  })
})
