import { describe, expect, it } from 'vitest'
import { matchesDueSearch, phoneDigits, type DueSearchFields } from './gewaehrleistung-due-search'

const golf: DueSearchFields = {
  plate: 'DEMO-GW-2Y',
  make: 'Volkswagen',
  model: 'Golf Variant',
  vin: 'WARRANTYDEMO00001',
  saleNumber: 'VS-2026-0001',
  customer: 'Max Mustermann',
  phone: '+43 650 5550002',
  dateLabels: ['16.12.2026'],
}

describe('matchesDueSearch', () => {
  it.each([
    'Golf',
    'Volkswagen',
    'demogw2y',
    'DEMO GW 2Y',
    'WARRANTYDEMO00001',
    'VS-2026-0001',
    '06505550002',
    '0650 5550002',
    '+43 650 5550002',
    'Mustermann Max',
    'Volkswagen Golf',
    '16.12.2026',
  ])('finds the vehicle by "%s"', (search) => {
    expect(matchesDueSearch(golf, search)).toBe(true)
  })

  it.each(['Passat', 'XYZ999', '0699 1111111'])('does not match "%s"', (search) => {
    expect(matchesDueSearch(golf, search)).toBe(false)
  })

  it('handles rows without plate, VIN or phone', () => {
    const bare = { ...golf, plate: '', vin: '', phone: '' }
    expect(matchesDueSearch(bare, 'Golf')).toBe(true)
    expect(matchesDueSearch(bare, '0650')).toBe(false)
  })

  it('finds the vehicle by a further number of the customer (AUT-4905)', () => {
    const several = { ...golf, furtherPhones: ['+43 316 555123'] }
    expect(matchesDueSearch(several, '0316 555123')).toBe(true)
    expect(matchesDueSearch(several, '06505550002')).toBe(true)
    expect(matchesDueSearch(golf, '0316 555123')).toBe(false)
  })

  it('keeps a local number tail that starts with 43', () => {
    const local = { ...golf, phone: '0664 4312345' }
    expect(matchesDueSearch(local, '4312345')).toBe(true)
    expect(phoneDigits('4312345')).toBe('4312345')
  })

  it('normalises country prefixes', () => {
    expect(phoneDigits('+43 650 5550002')).toBe('06505550002')
    expect(phoneDigits('0043 650 5550002')).toBe('06505550002')
  })
})
