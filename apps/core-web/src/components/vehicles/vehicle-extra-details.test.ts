import { describe, expect, it } from 'vitest'
import type { Vehicle } from '@/api/types'
import { findCo2Errors, hasVehicleExtraDetails } from './vehicle-extra-details'

const base = { make: 'VW', model: 'Golf', year: 2020 } as Vehicle

describe('hasVehicleExtraDetails', () => {
    it('is false for a new vehicle and for one with only core fields', () => {
        expect(hasVehicleExtraDetails(undefined)).toBe(false)
        expect(hasVehicleExtraDetails({ ...base, engine_code: '', co2_wltp_g_km: null } as Vehicle)).toBe(false)
    })
    it.each([
        ['engine_code', 'DFGA'],
        ['first_registration_date', '2021-04-12T00:00:00.000Z'],
        ['co2_wltp_g_km', 0],
        ['typenschein_no', 'TS-1'],
        ['nova_class', 'STANDARD'],
        ['emission_class', 'Euro 6d'],
    ])('is true when %s is filled', (field, value) => {
        expect(hasVehicleExtraDetails({ ...base, [field]: value } as Vehicle)).toBe(true)
    })
})

describe('findCo2Errors', () => {
    it.each([
        [{ co2_wltp_g_km: 700 }, ['co2_wltp_g_km']],
        [{ co2_nedc_g_km: -5 }, ['co2_nedc_g_km']],
        [{ co2_wltp_g_km: 12.5, co2_nedc_g_km: 601 }, ['co2_wltp_g_km', 'co2_nedc_g_km']],
        [{ co2_wltp_g_km: 0, co2_nedc_g_km: 600 }, []],
        [{ co2_wltp_g_km: null }, []],
        [{}, []],
    ])('%j -> %j', (values, expected) => {
        expect(Object.keys(findCo2Errors(values))).toEqual(expected)
    })
})
