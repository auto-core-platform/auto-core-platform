import { describe, expect, it } from 'vitest'

import type { StockTransfer } from '@/api/stock-transfers'
import { acceptProblem, buildAcceptRows, toAcceptLines } from './accept-return-draft'

const line = (id: string, returningQty: string) => ({ id, returningQty, sourceLocationId: 'bin-1' })
const transfer = (returnReason: StockTransfer['returnReason'] = 'NOT_ARRIVED') =>
  ({ returnReason, lines: [line('a', '2'), line('b', '1'), line('c', '0')] }) as unknown as StockTransfer
const bins = new Set(['bin-1'])

describe('accept return draft (AUT-3543)', () => {
  it('WHEN nothing is changed THEN every line on its way back goes into its old bin', () => {
    const rows = buildAcceptRows(transfer(), {}, bins)
    expect(acceptProblem(rows)).toBeNull()
    expect(toAcceptLines(rows)).toEqual([
      { id: 'a', acceptQty: 2, disposition: 'RESTOCK', locationId: 'bin-1' },
      { id: 'b', acceptQty: 1, disposition: 'RESTOCK', locationId: 'bin-1' },
    ])
  })

  it('WHEN one of two parts has not arrived THEN only the other is sent', () => {
    const rows = buildAcceptRows(transfer(), { b: { skipped: true, qty: '' } }, bins)
    expect(acceptProblem(rows)).toBeNull()
    expect(toAcceptLines(rows).map((sent) => sent.id)).toEqual(['a'])
  })

  it.each([
    ['every line is left out', { a: { skipped: true }, b: { skipped: true } }, bins, 'none'],
    ['the quantity exceeds what is on the way', { a: { qty: '3' } }, bins, 'qty'],
    ['the quantity is empty', { a: { qty: '' } }, bins, 'qty'],
    ['the quantity is unreadable', { a: { qty: '1x' } }, bins, 'qty'],
    ['the old bin is no longer active', {}, new Set<string>(), 'bin'],
  ])('WHEN %s THEN confirming is blocked', (_case, drafts, activeBins, problem) => {
    expect(acceptProblem(buildAcceptRows(transfer(), drafts, activeBins))).toBe(problem)
  })

  it('WHEN the quantity is typed in German writing THEN the number is sent (AUT-3541)', () => {
    const rows = buildAcceptRows(transfer(), { a: { qty: '1,5' } }, bins)
    expect(toAcceptLines(rows)[0]).toMatchObject({ acceptQty: 1.5 })
  })

  it('WHEN the goods were damaged THEN they are blocked without a bin', () => {
    const rows = buildAcceptRows(transfer('TRANSPORT_DAMAGE'), { a: { disposition: 'RESTOCK' } }, new Set())
    expect(toAcceptLines(rows)[0]).toEqual({ id: 'a', acceptQty: 2, disposition: 'BLOCKED' })
  })
})
