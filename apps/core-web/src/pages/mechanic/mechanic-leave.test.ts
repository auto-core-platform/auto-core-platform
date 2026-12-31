import { describe, expect, it } from 'vitest'
import { canCancelOwnLeave, mergeLeaveBookings, sortLeaveNewestFirst } from './mechanic-leave'
import type { LeaveRequest } from '@/api/hr'

describe('canCancelOwnLeave', () => {
  it('allows booked or requested leave starting today or later', () => {
    expect(canCancelOwnLeave({ status: 'BOOKED', startOn: '2030-05-02', leaveType: 'VACATION' }, '2030-05-02')).toBe(true)
    expect(canCancelOwnLeave({ status: 'BOOKED', startOn: '2030-06-01', leaveType: 'VACATION' }, '2030-05-02')).toBe(true)
    expect(canCancelOwnLeave({ status: 'REQUESTED', startOn: '2030-05-02', leaveType: 'VACATION' }, '2030-05-02')).toBe(true)
    expect(canCancelOwnLeave({ status: 'REQUESTED', startOn: '2030-06-01', leaveType: 'VACATION' }, '2030-05-02')).toBe(true)
  })

  it('rejects past, cancelled, or rejected leave', () => {
    expect(canCancelOwnLeave({ status: 'BOOKED', startOn: '2030-05-01', leaveType: 'VACATION' }, '2030-05-02')).toBe(false)
    expect(canCancelOwnLeave({ status: 'REQUESTED', startOn: '2030-05-01', leaveType: 'VACATION' }, '2030-05-02')).toBe(false)
    expect(canCancelOwnLeave({ status: 'CANCELLED', startOn: '2030-06-01', leaveType: 'VACATION' }, '2030-05-02')).toBe(false)
    expect(canCancelOwnLeave({ status: 'REJECTED', startOn: '2030-06-01', leaveType: 'VACATION' }, '2030-05-02')).toBe(false)
  })
})

describe('sortLeaveNewestFirst', () => {
  it('orders by start date descending without mutating the input', () => {
    const input = [{ startOn: '2030-01-01' }, { startOn: '2030-03-01' }] as LeaveRequest[]
    expect(sortLeaveNewestFirst(input).map((row) => row.startOn)).toEqual(['2030-03-01', '2030-01-01'])
    expect(input[0]?.startOn).toBe('2030-01-01')
  })
})

describe('mergeLeaveBookings', () => {
  it('joins the years and keeps each booking once', () => {
    const current = [{ id: 'a' }, { id: 'b' }] as LeaveRequest[]
    const next = [{ id: 'b' }, { id: 'c' }] as LeaveRequest[]
    expect(mergeLeaveBookings(current, undefined, next).map((row) => row.id)).toEqual(['a', 'b', 'c'])
  })
})
