import { describe, expect, it } from 'vitest'
import { findScanLine, resolveScan } from './pick-scan'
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
})

const lines = [line('a', 'BP-1014-ZF', 2), line('b', 'OIL 5W30', 0)]

describe('pick scan', () => {
  it('matches part numbers ignoring case, spaces and hyphens', () => {
    expect(findScanLine(lines, 'bp1014zf')?.workshopTaskLineItemId).toBe('a')
    expect(findScanLine(lines, ' BP 1014 ZF ')?.workshopTaskLineItemId).toBe('a')
    expect(findScanLine(lines, '')).toBeUndefined()
  })

  it('counts +1 until the open quantity is reached', () => {
    expect(resolveScan(lines, {}, 'BP-1014-ZF')).toMatchObject({ kind: 'counted', count: 1 })
    expect(resolveScan(lines, { a: 1 }, 'BP-1014-ZF')).toMatchObject({ kind: 'counted', count: 2 })
    expect(resolveScan(lines, { a: 2 }, 'BP-1014-ZF').kind).toBe('complete')
  })

  it('rejects unknown articles and already complete lines', () => {
    expect(resolveScan(lines, {}, 'WRONG-1')).toEqual({ kind: 'unknown', code: 'WRONG-1' })
    expect(resolveScan(lines, {}, 'OIL5W30').kind).toBe('complete')
  })
})
