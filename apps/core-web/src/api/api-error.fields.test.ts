import { describe, expect, it } from 'vitest'
import { getBadRequestFields, getFieldIssueMessage } from './api-error'

const badRequest = (message: unknown) => ({ status: 400, data: { statusCode: 400, message, code: 'HTTP_400' } })

describe('getBadRequestFields', () => {
  it('names the fields a 400 refused, once each', () => {
    expect(
      getBadRequestFields(badRequest(['email must be an email', 'first_name must be a string', 'email should not be empty'])),
    ).toEqual(['email', 'first_name'])
  })

  it('knows nothing about a message that is plain text or an error without a body', () => {
    expect(getBadRequestFields(badRequest('Customer not found'))).toEqual([])
    expect(getBadRequestFields(new Error('offline'))).toEqual([])
    expect(getBadRequestFields(undefined)).toEqual([])
  })

  it('AUT-2477: reads the fields from field_issues of VALIDATION_FAILED, once each', () => {
    const error = {
      status: 400,
      data: {
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        field_issues: [
          { field: 'wheels.0.treadDepth', code: 'too_small' },
          { field: 'name', code: 'required' },
          { field: 'name', code: 'blank' },
        ],
      },
    }
    expect(getBadRequestFields(error)).toEqual(['wheels.0.treadDepth', 'name'])
  })
})

describe('getFieldIssueMessage (AUT-2477)', () => {
  it('translates generic issue codes and domain codes, empty for unknown', () => {
    expect(getFieldIssueMessage('required')).not.toBe('')
    expect(getFieldIssueMessage('required')).not.toContain('issues.')
    expect(getFieldIssueMessage('REVENUE_GROUP_FIELD_BLANK')).not.toBe('')
    expect(getFieldIssueMessage('no_such_code_xyz')).toBe('')
  })
})
