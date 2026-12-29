import { describe, expect, it } from 'vitest'
import { findScanLines, resolveScan, resolveTypedQuantity } from './pick-scan'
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

  it('reads a quantity typed after a scan the same way', () => {
    const screws = [{ ...line('s', 'SCREW-1', 1500), unit: 'pcs' }]
    expect(resolveTypedQuantity(screws, 's', '1.200', 'de')).toMatchObject({ kind: 'counted', count: 1200 })
    expect(resolveTypedQuantity(screws, 's', '1.200', 'en')?.kind).toBe('invalid')
  })
})

describe('pick scan quantities (AUT-4080)', () => {
  const litres = (id: string, open: number) => ({ ...line(id, 'OIL-1', open), unit: 'l' })
  const screws = { ...line('s', 'SCREW-1', 20), unit: 'pcs' }

  it('sets the whole open quantity of a litre line with one scan', () => {
    expect(resolveScan([litres('a', 4.5)], { a: '0' }, 'OIL-1', 'de')).toMatchObject({ kind: 'counted', count: 4.5 })
    expect(resolveScan([litres('a', 4.5)], { a: '4,5' }, 'OIL-1', 'de').kind).toBe('complete')
  })

  it('keeps an entered comma quantity and fills the next line of the same part first', () => {
    expect(resolveScan([litres('a', 4.5)], { a: '3,5' }, 'OIL-1', 'de')).toMatchObject({ kind: 'counted', count: 3.5 })
    expect(resolveScan([litres('a', 4.5), litres('b', 2)], { a: '3,5', b: '0' }, 'OIL-1', 'de')).toMatchObject({
      count: 2,
      line: { workshopTaskLineItemId: 'b' },
    })
  })

  it('never counts pieces above the open quantity', () => {
    const half = { ...line('h', 'HALF-1', 4.5), unit: null }
    expect(resolveScan([half], { h: '3' }, 'HALF-1', 'de')).toMatchObject({ kind: 'counted', count: 4 })
    expect(resolveScan([half], { h: '4' }, 'HALF-1', 'de').kind).toBe('complete')
  })

  it('takes a typed number as the quantity of the last scanned line, capped at the open one', () => {
    expect(resolveTypedQuantity([screws], 's', '20', 'de')).toMatchObject({ kind: 'counted', count: 20 })
    expect(resolveTypedQuantity([screws], 's', '35', 'de')).toMatchObject({ kind: 'counted', count: 20 })
    expect(resolveTypedQuantity([litres('a', 4.5)], 'a', '3,5', 'de')).toMatchObject({ kind: 'counted', count: 3.5 })
    expect(resolveTypedQuantity([screws], 's', '2,5', 'de')?.kind).toBe('invalid')
  })

  it('leaves codes to the scan: nothing scanned yet, an EAN, or a short part number', () => {
    expect(resolveTypedQuantity([screws], null, '20', 'de')).toBeNull()
    expect(resolveTypedQuantity([screws], 's', '4006381333931', 'de')).toBeNull()
    expect(resolveTypedQuantity([screws, line('n', '1200', 1)], 's', '1200', 'de')).toBeNull()
    expect(resolveTypedQuantity([screws], 's', 'SCREW-1', 'de')).toBeNull()
  })
})

describe('pick scan with ordered quantity (AUT-4080)', () => {
  const oil = { ...line('a', 'OIL-1', 4.5), unit: 'l', displayOpenQuantity: 2 }
  const screws = { ...line('s', 'SCREW-1', 20), unit: 'pcs', displayOpenQuantity: 3 }

  it('counts a litre line only up to the open quantity shown', () => {
    expect(resolveScan([oil], { a: '0' }, 'OIL-1', 'de')).toMatchObject({ kind: 'counted', count: 2 })
    expect(resolveScan([oil], { a: '2' }, 'OIL-1', 'de').kind).toBe('complete')
    expect(resolveTypedQuantity([oil], 'a', '20', 'de')).toMatchObject({ kind: 'counted', count: 2 })
  })

  it('counts a piece line only up to the open quantity shown', () => {
    expect(resolveScan([screws], { s: '2' }, 'SCREW-1', 'de')).toMatchObject({ kind: 'counted', count: 3 })
    expect(resolveScan([screws], { s: '3' }, 'SCREW-1', 'de').kind).toBe('complete')
    expect(resolveTypedQuantity([screws], 's', '20', 'de')).toMatchObject({ kind: 'counted', count: 3 })
  })

  it('counts nothing on a fully ordered line', () => {
    const ordered = { ...oil, displayOpenQuantity: 0 }
    expect(resolveScan([ordered], {}, 'OIL-1', 'de').kind).toBe('complete')
    expect(resolveTypedQuantity([ordered], 'a', '2', 'de')?.kind).toBe('complete')
  })
})
