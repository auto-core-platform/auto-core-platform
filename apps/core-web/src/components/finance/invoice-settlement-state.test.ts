import { describe, expect, it } from 'vitest'

import { takesNoRegisterPayment } from './invoice-settlement-state'

describe('takesNoRegisterPayment', () => {
  it.each(['OFF', 'UNKNOWN', 'REQUIRED_ACP_TSE', 'REQUIRED_ACP_RKSV'])('%s', (mode) => {
    expect(takesNoRegisterPayment(mode)).toBe(mode !== 'REQUIRED_ACP_RKSV')
  })

  it('leaves the external register alone', () => {
    expect(takesNoRegisterPayment('REQUIRED_EXTERNAL_KASSE')).toBe(false)
  })
})
