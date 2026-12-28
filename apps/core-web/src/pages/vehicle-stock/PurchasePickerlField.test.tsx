import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { autoPickerlInput, formatPickerlMonth, parsePickerlInput } from '@/features/vehicle-stock/pickerl-month'
import { PurchasePickerlField } from './PurchasePickerlField'
import { emptyRegistration, registrationToPayload } from './PurchaseRegistrationFields'
import { hasInvalidPurchaseNumber } from './purchase-validation'

const records = vi.hoisted(() => ({ value: [] as unknown[] }))
vi.mock('@/api/vehicle-inspection-records', () => ({ useVehicleInspectionRecords: () => ({ data: records.value }) }))

function Field({ knownVehicleId }: { knownVehicleId?: string }) {
  const [value, setValue] = useState('')
  return <PurchasePickerlField value={value} disabled={false} knownVehicleId={knownVehicleId} onChange={setValue} />
}

afterEach(() => {
  cleanup()
  records.value = []
})

describe('Pickerl at the purchase (AUT-3604)', () => {
  it('WHEN a month is typed as MM/JJJJ THEN it is sent as YYYY-MM and an empty field clears it', () => {
    const payload = (text: string) => registrationToPayload({ ...emptyRegistration, pickerl_valid_until: text }).pickerl_valid_until
    expect(payload('05/2027')).toBe('2027-05')
    expect(payload('')).toBeNull()
    expect(parsePickerlInput('5.2027')).toBe('2027-05')
    expect(formatPickerlMonth('2027-05')).toBe('05/2027')
  })

  it('WHEN 052027 is typed on a digits-only keypad THEN the separator is inserted and 2027-05 is sent', () => {
    render(<Field />)
    const input = screen.getByLabelText<HTMLInputElement>('Pickerl bis (MM/JJJJ)')
    for (const digit of '052027') fireEvent.change(input, { target: { value: input.value + digit } })
    expect(input).toHaveValue('05/2027')
    expect(registrationToPayload({ ...emptyRegistration, pickerl_valid_until: input.value }).pickerl_valid_until).toBe('2027-05')
  })

  it('WHEN a separator is typed or deleted by hand THEN it is not doubled or forced back', () => {
    expect(autoPickerlInput('05//', '05/')).toBe('05/')
    expect(autoPickerlInput('5/', '5')).toBe('5/')
    expect(autoPickerlInput('05', '05/')).toBe('05')
  })

  it('WHEN the month is unreadable THEN an inline error shows and the purchase is not saved', () => {
    render(<Field />)
    const input = screen.getByLabelText('Pickerl bis (MM/JJJJ)')
    fireEvent.change(input, { target: { value: '13/2027' } })
    fireEvent.blur(input)
    expect(screen.getByRole('alert')).toHaveTextContent('Monat als MM/JJJJ eingeben')
    expect(hasInvalidPurchaseNumber({ purchase_price: '1', pickerl_valid_until: '13/2027' })).toBe(true)
  })

  it('WHEN the known car already has a record THEN its month is named and the field stays empty', () => {
    records.value = [{ plaketten_valid_until_year: 2027, plaketten_valid_until_month: 5 }]
    render(<Field knownVehicleId="v1" />)
    expect(screen.getByText('Laut Fahrzeugakte: 05/2027')).toBeInTheDocument()
    expect(screen.getByLabelText('Pickerl bis (MM/JJJJ)')).toHaveValue('')
  })

  it('WHEN the car is unknown THEN no record line shows', () => {
    records.value = [{ plaketten_valid_until_year: 2027, plaketten_valid_until_month: 5 }]
    render(<Field />)
    expect(screen.queryByText(/Laut Fahrzeugakte/)).toBeNull()
  })
})
