import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RequestedTextNote } from '@/components/workshop/RequestedTextNote'
import { toTaskLineItems } from './TaskList'

describe('toTaskLineItems (AUT-2309)', () => {
  const task = {
    id: 'task-1',
    lineItems: [{ id: 'l1', type: 'PART', itemNo: 'WB-1022-MAN', description: 'Wiper Blades', qty: 1, unitPrice: 9, requestedText: 'Kennzeichenhalter vorne' }],
  } as unknown as Parameters<typeof toTaskLineItems>[0]

  it('passes the mechanic text through so the order editor can show the note', () => {
    const [item] = toTaskLineItems(task)
    expect(item.requestedText).toBe('Kennzeichenhalter vorne')
    render(<RequestedTextNote requestedText={item.requestedText} description={item.description} />)
    expect(screen.getByTestId('requested-text-note')).toBeInTheDocument()
  })

  it('defaults to null without a request text', () => {
    const noText = { ...task, lineItems: [{ ...task.lineItems![0], requestedText: undefined }] } as typeof task
    expect(toTaskLineItems(noText)[0].requestedText).toBeNull()
  })
})

describe('toTaskLineItems (AUT-4074)', () => {
  it('passes payer and discount of a line through, so other terms are not merged into', () => {
    const task = {
      id: 'task-1',
      lineItems: [{ id: 'l1', type: 'PART', itemNo: 'OF-1025', description: 'Ölfilter', qty: 1, unitPrice: 10, costBearer: 'WARRANTY', lineDiscountPercent: 20 }],
    } as unknown as Parameters<typeof toTaskLineItems>[0]
    expect(toTaskLineItems(task)[0]).toMatchObject({ costBearer: 'WARRANTY', lineDiscountPercent: 20 })
  })
})
