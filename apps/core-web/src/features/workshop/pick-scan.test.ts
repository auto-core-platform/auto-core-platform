import { describe, expect, it } from 'vitest'
import { findScanLines, resolveScan } from './pick-scan'
import type { WorkshopPickDrawerLine } from './pick-quantities'

const line = (id: string, itemNo: string, openQuantity: number): WorkshopPickDrawerLine => ({
  workshopTaskLineItemId: id,
  taskId: 't1',
  taskTitle: 'Service',
  itemNo,
  description: itemNo,
  requiredQuantity: openQuantity,
  pickedQuantity: 0,
  openQuantity,
  displayOpenQuantity: openQuantity,
})

const lines = [line('a', 'BP-1014-ZF', 2), line('b', 'OIL 5W30', 0)]

describe('pick scan', () => {
  it('matches part numbers ignoring case, spaces and hyphens', () => {
    expect(findScanLines(lines, 'bp1014zf')[0]?.workshopTaskLineItemId).toBe('a')
    expect(findScanLines(lines, ' BP 1014 ZF ')[0]?.workshopTaskLineItemId).toBe('a')
    expect(findScanLines(lines, '')).toEqual([])
  })

  it('matches by EAN, normalized the same way', () => {
    const withEan = [{ ...line('a', 'BP-1014-ZF', 2), ean: '4006381333931' }]
    expect(findScanLines(withEan, '4006381333931')).toHaveLength(1)
    expect(findScanLines(withEan, '4006381333932')).toHaveLength(0)
  })

  it('counts +1 from the visible quantity until the open quantity is reached', () => {
    expect(resolveScan(lines, { a: '0' }, 'BP-1014-ZF', 'de')).toMatchObject({ kind: 'counted', count: 1 })
    expect(resolveScan(lines, { a: '1' }, 'BP-1014-ZF', 'de')).toMatchObject({ kind: 'counted', count: 2 })
    expect(resolveScan(lines, { a: '2' }, 'BP-1014-ZF', 'de').kind).toBe('complete')
    expect(resolveScan(lines, { a: '' }, 'BP-1014-ZF', 'de')).toMatchObject({ kind: 'counted', count: 1 })
  })

  it('counts onto the next line when the same part sits on several lines', () => {
    const twice = [line('a', 'OIL-1', 1), line('b', 'oil 1', 2)]
    expect(resolveScan(twice, { a: '0', b: '0' }, 'OIL-1', 'de')).toMatchObject({ kind: 'counted', count: 1, line: { workshopTaskLineItemId: 'a' } })
    expect(resolveScan(twice, { a: '1', b: '1' }, 'OIL-1', 'de')).toMatchObject({ kind: 'counted', count: 2, line: { workshopTaskLineItemId: 'b' } })
    expect(resolveScan(twice, { a: '1', b: '2' }, 'OIL-1', 'de').kind).toBe('complete')
  })

  it('rejects unknown articles and already complete lines', () => {
    expect(resolveScan(lines, {}, 'WRONG-1', 'de')).toEqual({ kind: 'unknown', code: 'WRONG-1' })
    expect(resolveScan(lines, {}, 'OIL5W30', 'de').kind).toBe('complete')
  })
})

describe('pick scan after a typed quantity with a thousands dot (AUT-4081)', () => {
  it('counts on from 1200, not from 1.2', () => {
    expect(resolveScan([line('a', 'SCREW-1', 1500)], { a: '1.200' }, 'SCREW-1', 'de')).toMatchObject({ count: 1201 })
  })
})
