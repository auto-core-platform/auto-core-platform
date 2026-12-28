import { describe, expect, it } from 'vitest'
import { planScanPrefill } from './vehicle-scan-prefill'

const field = (normalized: unknown, extra: Record<string, unknown> = {}) =>
  ({ raw: null, normalized, uncertainty: 0.05, ...extra }) as never

const fields = {
  plate: field('W-1234'),
  vin: field('WVWZZZSYNTH000001'),
  make: field('Synthetic'),
  model: field('Demo'),
  year: field(2019),
  firstRegistration: field('2019-03-12'),
  co2: field(119, { cycle: 'WLTP' }),
  holder: field({ firstName: 'pilot', lastName: 'customer' }),
  nationalcode: field('NC1001', { uncertainty: 0.6 }),
}

describe('planScanPrefill (AUT-3644)', () => {
  it('fills every empty field and reports each recognised value', () => {
    const plan = planScanPrefill(fields, {})

    expect(plan.form).toEqual({ plate: 'W-1234', vin: 'WVWZZZSYNTH000001', make: 'Synthetic', model: 'Demo', year: '2019', national_code: 'NC1001' })
    expect(plan.regulatory).toEqual({ first_registration_date: '2019-03-12', co2_wltp_g_km: 119 })
    expect(plan.rows.map((row) => [row.key, row.status])).toEqual([
      ['plate', 'filled'], ['vin', 'filled'], ['make', 'filled'], ['model', 'filled'], ['year', 'filled'],
      ['nationalcode', 'filled'], ['firstRegistration', 'filled'], ['co2', 'filled'], ['holder', 'unsaved'],
    ])
    expect(plan.rows.find((row) => row.key === 'holder')?.value).toBe('pilot customer')
    expect(plan.rows.filter((row) => row.uncertain).map((row) => row.key)).toEqual(['nationalcode'])
  })

  it('never replaces a value typed by hand', () => {
    const plan = planScanPrefill(fields, {
      plate: 'G-9', vin: 'wvwzzz-synth 000001', make: 'Opel', model: 'demo', year: '2001', national_code: 'NC9',
      first_registration_date: '2001-01-01', co2_wltp_g_km: 0,
    })

    expect(plan.form).toEqual({})
    expect(plan.regulatory).toEqual({})
    const status = Object.fromEntries(plan.rows.map((row) => [row.key, row.status]))
    expect(status).toMatchObject({ plate: 'kept', make: 'kept', model: 'same', year: 'kept', co2: 'kept', nationalcode: 'kept' })
  })

  it('does not fill CO2 with an unknown cycle and skips unrecognised fields', () => {
    const plan = planScanPrefill({ co2: field(119, { cycle: null }), make: field(null) }, {})

    expect(plan.regulatory).toEqual({})
    expect(plan.rows).toEqual([{ key: 'co2', value: '119 g/km', status: 'unsaved', uncertain: false }])
  })
})
