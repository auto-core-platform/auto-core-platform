import { describe, expect, it } from 'vitest'
import { formatTargetInput, parseTargetInput } from './workshop-kpi-targets-model'

describe('workshop KPI target input', () => {
  it('parses numbers with comma or dot and clears on empty', () => {
    expect(parseTargetInput('85')).toBe(85)
    expect(parseTargetInput(' 85,5 ')).toBe(85.5)
    expect(parseTargetInput('100.25')).toBe(100.25)
    expect(parseTargetInput('')).toBeNull()
  })

  it.each(['0', '0,5', '201', 'abc', '85,123', '-5', '8 5'])('rejects %s', (text) => {
    expect(parseTargetInput(text)).toBe('invalid')
  })

  it('formats API values for the input', () => {
    expect(formatTargetInput('85.00')).toBe('85')
    expect(formatTargetInput('85.50')).toBe('85,5')
    expect(formatTargetInput(null)).toBe('')
  })
})
