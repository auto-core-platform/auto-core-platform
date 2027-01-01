import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { formatCustomerValue } from './customer-values'

registerGermanUiForTests()

const format = (field: string, value: unknown) => {
  const t: TFunction<'customers'> = i18n.getFixedT('de', 'customers')
  return formatCustomerValue(field, value, t, 'de')
}

describe('formatCustomerValue: phone numbers (AUT-4905)', () => {
  it('reads a list with kind and note', () => {
    const list = [
      { phone: '0664 1', kind: 'MOBILE', note: 'ab 17 Uhr' },
      { phone: '0316 2', kind: null, note: null },
    ]
    expect(format('further_phones', list)).toBe('0664 1 (Mobil, ab 17 Uhr), 0316 2')
    expect(format('phone_numbers', list)).toBe('0664 1 (Mobil, ab 17 Uhr), 0316 2')
  })

  it('shows an empty list as no value and a kind in words', () => {
    expect(format('further_phones', [])).toBe('—')
    expect(format('phone_kind', 'WORK')).toBe('Arbeit')
  })
})
