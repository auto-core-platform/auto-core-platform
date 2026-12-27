import type { Customer } from '@/api/types'

/** Second line of a picker hit: town, phone and number plates, as far as they exist. */
export function customerHitDetail({ address_city, phone, vehicle_plates }: Customer): string {
  return [address_city, phone, vehicle_plates?.join(', ')].filter(Boolean).join(' · ')
}

/** Start values of the quick create from what was typed: e-mail, phone number or name. */
export function newCustomerValues(search: string): Partial<Customer> {
  const text = search.trim()
  if (text.includes('@')) return { email: text }
  if (/^\+?\d[\d\s/().-]*$/.test(text)) return { phone: text }
  const words = text.split(/\s+/)
  const lastName = words.pop() ?? ''
  return { first_name: words.join(' '), last_name: lastName }
}
