import { describe, expect, it } from 'vitest'
import { i18n } from '@/lib/i18n'
import { getSaveErrorMessage } from './save-error-message'

const httpError = (status: number, data: Record<string, unknown>) =>
  Object.assign(new Error('x'), { status, data })

describe('getSaveErrorMessage', () => {
  it('shows the connection hint for a network error without status', () => {
    expect(getSaveErrorMessage(new TypeError('Failed to fetch'))).toBe(
      i18n.t('common:documentSave.checkConnection'),
    )
  })

  it('names the fields of a 400 with a validator message list', () => {
    const message = getSaveErrorMessage(
      httpError(400, {
        statusCode: 400,
        code: 'HTTP_400',
        message: ['items.0.taxRate must not be greater than 100', 'vendorId must be a UUID'],
      }),
    )
    expect(message).toContain('items.0.taxRate, vendorId')
    expect(message).not.toBe(i18n.t('common:documentSave.checkConnection'))
  })

  it('AUT-2477: names the fields of a VALIDATION_FAILED answer', () => {
    const message = getSaveErrorMessage(
      httpError(400, {
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        field_issues: [
          { field: 'vendorId', code: 'invalid_uuid' },
          { field: 'items.0.taxRate', code: 'too_large' },
        ],
      }),
    )
    expect(message).toContain('vendorId, items.0.taxRate')
  })

  it('truncates long field lists', () => {
    const message = getSaveErrorMessage(
      httpError(400, { message: ['a x', 'b x', 'c x', 'd x'] }),
    )
    expect(message).toContain('a, b, c, …')
  })

  it('shows the reload hint for a 409', () => {
    expect(getSaveErrorMessage(httpError(409, { code: 'HTTP_409' }))).toBe(
      i18n.t('common:documentSave.conflict'),
    )
  })

  it('keeps domain error codes for 4xx', () => {
    const message = getSaveErrorMessage(httpError(400, { code: 'VEHICLE_HAS_ACTIVE_ORDER' }))
    expect(message).toBe(i18n.t('errors:codes.VEHICLE_HAS_ACTIVE_ORDER'))
  })

  it('does not claim a network problem for a 400 without fields', () => {
    expect(getSaveErrorMessage(httpError(400, { code: 'HTTP_400' }))).toBe(
      i18n.t('errors:codes.HTTP_400'),
    )
  })
})
