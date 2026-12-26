import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { bringPayload, changedBringPayload, EMPTY_BRING_FIELDS } from '@/features/workshop/bring-time/bring-fields'
import { BringTimeFields } from './BringTimeFields'

const START = '2027-01-13T10:00:00.000Z' // 11:00 in Vienna

function Harness() {
  const [value, setValue] = useState(EMPTY_BRING_FIELDS)
  return (
    <>
      <BringTimeFields value={value} onChange={setValue} startAt={START} timezone="Europe/Vienna" />
      <output>{JSON.stringify(bringPayload(value))}</output>
    </>
  )
}

const sent = () => screen.getByRole('status').textContent

describe('BringTimeFields (AUT-4622)', () => {
  it('sends nothing while empty, and a typed time on the day of the work', () => {
    render(<Harness />)
    expect(sent()).toBe('{}')
    fireEvent.change(screen.getByLabelText('Bringzeit'), { target: { value: '07:30' } })
    fireEvent.blur(screen.getByLabelText('Bringzeit'))
    expect(sent()).toBe('{"bringAt":"2027-01-13T06:30:00.000Z"}')
  })

  it('keeps a day chosen before the time is typed', () => {
    render(<Harness />)
    const date = screen.getByLabelText('Bringdatum')
    fireEvent.change(date, { target: { value: '12.01.2027' } })
    fireEvent.blur(date)
    expect(sent()).toBe('{}')
    fireEvent.change(screen.getByLabelText('Bringzeit'), { target: { value: '18:00' } })
    fireEvent.blur(screen.getByLabelText('Bringzeit'))
    expect(date).toHaveValue('12.01.2027')
    expect(sent()).toBe('{"bringAt":"2027-01-12T17:00:00.000Z"}')
  })

  it('hides the time for a waiting customer and marks a key drop', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Schlüsselabgabe' }))
    expect(sent()).toBe('{"keyDrop":true}')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kunde wartet' }))
    expect(screen.queryByLabelText('Bringzeit')).not.toBeInTheDocument()
    expect(sent()).toBe('{"customerWaits":true}')
  })

  it('sends only what changed against the booked appointment', () => {
    const booked = { bringAt: '2027-01-13T06:30:00.000Z', customerWaits: false, keyDrop: false }
    expect(changedBringPayload(booked, booked)).toEqual({})
    expect(changedBringPayload(booked, { ...booked, bringAt: '' })).toEqual({ bringAt: null })
    expect(changedBringPayload(booked, { ...booked, customerWaits: true })).toEqual({ customerWaits: true })
  })
})
