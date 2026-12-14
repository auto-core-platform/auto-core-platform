import { describe, expect, it } from 'vitest'
import { tyreOutboundWarning } from './tyre-outbound-warning'

type Input = Parameters<typeof tyreOutboundWarning>[1]

function evaluation(minimumTreadMm: number, reasonCodes: string[], ageMonths: number | null = null, extra: Record<string, unknown> = {}) {
  return { minimumTreadMm, reasonCodes, ...extra, dot: ageMonths === null ? null : { ageMonths } }
}

function recorded(...evaluations: ReturnType<typeof evaluation>[]): Input {
  return { recordedEvaluation: Object.fromEntries(evaluations.map((e, i) => [`P${i}`, e])) } as unknown as Input
}

describe('tyreOutboundWarning', () => {
  it('reports winter tread and age of the worst wheel (TS-000002: 3.6 mm, 115 months)', () => {
    const warning = tyreOutboundWarning('check-out', recorded(
      evaluation(3.6, ['AT_WINTER_TREAD_INSUFFICIENT', 'DOT_REPLACEMENT_RECOMMENDED'], 115),
      evaluation(3.9, ['AT_WINTER_TREAD_INSUFFICIENT'], 110),
    ))
    expect(warning).toEqual({ minTreadMm: 3.6, ageMonths: 115, belowWinter: true, winterLimitMm: 4, urgentOther: false, belowLegal: false, tooOld: true })
  })

  it('returns null for a healthy set (TS-000001: 5.5 mm)', () => {
    expect(tyreOutboundWarning('check-out', recorded(evaluation(5.5, ['AT_WINTER_RULE_NOTICE'], 20)))).toBeNull()
  })

  it('ignores other actions', () => {
    expect(tyreOutboundWarning('move', recorded(evaluation(3.6, ['AT_WINTER_TREAD_INSUFFICIENT'], 115)))).toBeNull()
  })

  it('returns null when nothing is evaluated', () => {
    expect(tyreOutboundWarning('check-out', { latestMeasurement: null, recordedEvaluation: null })).toBeNull()
  })

  it('prefers the latest measurement wheels over the recorded evaluation', () => {
    const input = {
      latestMeasurement: { wheels: [{ evaluation: evaluation(1.2, ['TREAD_BELOW_LEGAL_MINIMUM']) }] },
      recordedEvaluation: { FL: evaluation(6, []) },
    } as unknown as Input
    expect(tyreOutboundWarning('check-out', input)).toMatchObject({ belowLegal: true, minTreadMm: 1.2, ageMonths: null })
  })

  it.each([[4], [5], [6]])('takes the winter limit from the wheel profile (%s mm)', (limit) => {
    const warning = tyreOutboundWarning('check-out', recorded(
      evaluation(limit - 0.4, ['AT_WINTER_TREAD_INSUFFICIENT'], null, { thresholds: { legalMinimumMm: limit } }),
    ))
    expect(warning?.winterLimitMm).toBe(limit)
  })

  it('warns for a red state without tread or age finding (DE_ALPINE_MISSING)', () => {
    const warning = tyreOutboundWarning('check-out', recorded(evaluation(6, ['DE_ALPINE_MISSING'], null, { status: 'URGENT' })))
    expect(warning).toMatchObject({ urgentOther: true, belowWinter: false })
  })
})
