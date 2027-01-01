import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { CustomerRecord } from '@/api/customers'
import { i18n } from '@/lib/i18n'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import { deCustomers } from '@/test/de-customers'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CustomerPeekContent } from './CustomerPeekContent'

registerGermanUiForTests()

const MOBILE: CustomerPhoneNumber = { phone: '0664 1000001', kind: 'MOBILE', note: null }
const WORK: CustomerPhoneNumber = { phone: '0316 555123', kind: 'WORK', note: 'ab 17 Uhr' }

function contactText(phone_numbers: CustomerPhoneNumber[] | undefined) {
  const customer = { id: 'c1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster', phone: MOBILE.phone, phone_numbers }
  render(<CustomerPeekContent customer={customer as unknown as CustomerRecord} t={i18n.getFixedT('de', 'customers')} />)
  return screen.getByText(deCustomers.list.columns.contact).nextElementSibling?.textContent
}

describe('CustomerPeekContent phone numbers (AUT-4905)', () => {
  it('lists all numbers with kind and note, the preferred one first', () => {
    expect(contactText([MOBILE, WORK])).toBe('0664 1000001Mobil0316 555123Arbeit, ab 17 Uhr')
  })

  it('shows one plain number alone, as before', () => {
    expect(contactText([{ ...MOBILE, kind: null }])).toBe('0664 1000001')
  })
})
