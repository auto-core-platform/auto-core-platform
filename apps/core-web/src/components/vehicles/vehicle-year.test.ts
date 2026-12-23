import { describe, expect, it } from 'vitest'
import { isVehicleYearRequired, optionalVehicleYearMessage, maxVehicleYear, vehicleYearMessage, vehicleYearProblem, yearFromFirstRegistration } from './vehicle-year'

const now = new Date('2026-12-09T10:00:00Z')

describe('vehicle year helpers', () => {
    it('allows up to the current year plus one', () => {
        expect(maxVehicleYear(now)).toBe(2027)
        expect(vehicleYearProblem('2027', now)).toBeNull()
        expect(vehicleYearProblem(1900, now)).toBeNull()
    })

    it('flags empty and out-of-range years', () => {
        expect(vehicleYearProblem('', now)).toBe('required')
        expect(vehicleYearProblem('2099', now)).toBe('range')
        expect(vehicleYearProblem('1899', now)).toBe('range')
        expect(vehicleYearProblem('2020.5', now)).toBe('range')
    })

    it('suggests the year of the first registration only when it is usable', () => {
        expect(yearFromFirstRegistration('2019-05-17', now)).toBe('2019')
        expect(yearFromFirstRegistration('2099-01-01', now)).toBeNull()
        expect(yearFromFirstRegistration(null, now)).toBeNull()
        expect(yearFromFirstRegistration('', now)).toBeNull()
    })
})

describe('vehicleYearMessage', () => {
    const messages = { required: 'required', range: 'range' }
    it('returns true or the matching message', () => {
        expect(vehicleYearMessage('2020', messages, now)).toBe(true)
        expect(vehicleYearMessage('', messages, now)).toBe('required')
        expect(vehicleYearMessage('2099', messages, now)).toBe('range')
    })

    it('asks for a year only on a vehicle that already has one (AUT-2836)', () => {
        const messages = { required: 'required', range: 'range' }
        expect(isVehicleYearRequired(undefined)).toBe(false)
        expect(isVehicleYearRequired({ year: 0 })).toBe(false)
        expect(isVehicleYearRequired({ year: 2018 })).toBe(true)
        expect(optionalVehicleYearMessage('', false, messages)).toBe(true)
        expect(optionalVehicleYearMessage('', true, messages)).toBe('required')
        expect(optionalVehicleYearMessage('1800', false, messages)).toBe('range')
    })
})
