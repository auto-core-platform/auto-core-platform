import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'
import { toTransferPayloadLines, TRANSFER_MAX_QTY, type DraftLine } from './stock-transfer-create-parts'

const t = ((key: string) => key) as unknown as TFunction<['inventory', 'common']>
const line = (requestedQty: string): DraftLine => ({ catalogItemId: 'c1', sku: 'SKU-1', name: 'Part', requestedQty })

describe('toTransferPayloadLines', () => {
  it('accepts the maximum quantity', () => {
    expect(toTransferPayloadLines([line(String(TRANSFER_MAX_QTY))], false, t)[0].requestedQty).toBe(TRANSFER_MAX_QTY)
  })

  it('rejects a quantity above the maximum', () => {
    expect(() => toTransferPayloadLines([line('100000000')], false, t)).toThrow('inventory:stockTransfers.create.qtyAboveMax')
  })

  it('rejects a non-positive quantity', () => {
    expect(() => toTransferPayloadLines([line('0')], false, t)).toThrow('invalidQuantityForSku')
  })

  it('AUT-3541: reads "1.200" as 1200 and "2,5" as 2.5', () => {
    expect(toTransferPayloadLines([line('1.200')], false, t)[0].requestedQty).toBe(1200)
    expect(toTransferPayloadLines([line('2,5')], false, t)[0].requestedQty).toBe(2.5)
  })
})
