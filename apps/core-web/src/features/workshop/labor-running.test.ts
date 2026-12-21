import { describe, expect, it } from 'vitest'
import { runningLaborMechanic } from './labor-running'

describe('runningLaborMechanic', () => {
  it('returns the mechanic named by the refusal', () => {
    const error = {
      response: { status: 409, data: { code: 'WORKSHOP_TASK_LABOR_RUNNING', mechanicName: 'Lukas Hofer' } },
    }
    expect(runningLaborMechanic(error)).toBe('Lukas Hofer')
  })

  it('is null for any other error', () => {
    expect(runningLaborMechanic(new Error('boom'))).toBeNull()
    expect(runningLaborMechanic({ response: { status: 409, data: { code: 'HTTP_409' } } })).toBeNull()
  })
})
