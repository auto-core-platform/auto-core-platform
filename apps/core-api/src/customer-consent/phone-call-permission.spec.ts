import { describe, expect, it } from '@jest/globals';
import {
  isPhoneCallAllowed,
  PHONE_CALL_PURPOSES,
  type PhoneCallPurpose,
} from './phone-call-permission.js';

const OTHER_PURPOSES = PHONE_CALL_PURPOSES.filter(
  (purpose) => purpose !== 'KVA_FOLLOW_UP',
);

describe('isPhoneCallAllowed (AUT-2539)', () => {
  it('allows "unknown" for the estimate follow-up', () => {
    expect(isPhoneCallAllowed('UNKNOWN', 'KVA_FOLLOW_UP')).toBe(true);
  });

  it.each(OTHER_PURPOSES)('treats "unknown" as blocked for %s', (purpose) => {
    expect(isPhoneCallAllowed('UNKNOWN', purpose)).toBe(false);
  });

  it.each([...PHONE_CALL_PURPOSES])(
    'never allows a blocked customer, purpose %s',
    (purpose: PhoneCallPurpose) => {
      expect(isPhoneCallAllowed('BLOCKED', purpose)).toBe(false);
    },
  );

  it.each([...PHONE_CALL_PURPOSES])('allows a granted customer for %s', (purpose) => {
    expect(isPhoneCallAllowed('GRANTED', purpose)).toBe(true);
  });
});
