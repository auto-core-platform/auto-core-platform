import { describe, expect, it } from 'vitest'
import { removalMissingKey } from './removal-rules'

describe('removalMissingKey (AUT-4333)', () => {
  it('accepts a reason or a consent for the advertising block', () => {
    expect(removalMissingKey('mail_stop', 'asked', null)).toBeNull()
    expect(removalMissingKey('mail_stop', '', 'c1')).toBeNull()
    expect(removalMissingKey('mail_stop', '  ', null)).toBe('advertisingBlock.missingEither')
  })

  it('needs both for a privacy objection', () => {
    expect(removalMissingKey('privacy_objection', 'asked', null)).toBe('advertisingBlock.missingConsent')
    expect(removalMissingKey('privacy_objection', '', 'c1')).toBe('advertisingBlock.missingReason')
    expect(removalMissingKey('privacy_objection', 'asked', 'c1')).toBeNull()
  })
})
