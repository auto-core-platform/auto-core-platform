import { describe, expect, it } from 'vitest'
import { contextPayload, EMPTY_TRANSFER_CONTEXT } from './stock-transfer-context-fields'

describe('contextPayload', () => {
  it('sends nothing for an empty context', () => {
    expect(contextPayload(EMPTY_TRANSFER_CONTEXT)).toEqual({})
    expect(contextPayload({ note: '   ', neededBy: '', workshopOrderId: '' })).toEqual({})
  })

  it('sends the trimmed note, the date and the order', () => {
    expect(contextPayload({ note: ' Kunde holt morgen ab ', neededBy: '2026-12-15', workshopOrderId: 'o-1' })).toEqual({
      note: 'Kunde holt morgen ab',
      neededBy: '2026-12-15',
      workshopOrderId: 'o-1',
    })
  })
})
