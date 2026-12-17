import {
  hashVerifyPayload,
  normalizeEmail,
  normalizePlate,
} from './online-booking-normalize.js';
import {
  isDemoOtpEnabled,
  generateOtpCode,
  hashOtpCode,
  otpMatches,
} from './online-booking-otp.js';

describe('online booking OTP', () => {
  it('generates six digits', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(generateOtpCode()).toMatch(/^\d{6}$/);
    }
  });

  it('matches only the code and request it was hashed for', () => {
    const hash = hashOtpCode('req-1', '123456');
    expect(hash).not.toContain('123456');
    expect(otpMatches('req-1', '123456', hash)).toBe(true);
    expect(otpMatches('req-1', '654321', hash)).toBe(false);
    expect(otpMatches('req-2', '123456', hash)).toBe(false);
  });
});

describe('online booking normalisation', () => {
  it('normalises email and plate for the per-person limit', () => {
    expect(normalizeEmail('  Max@Example.COM ')).toBe('max@example.com');
    expect(normalizePlate('w-123 ab')).toBe('W123AB');
  });

  it('hashes a verify payload by its outcome-deciding fields', () => {
    const base = {
      requestId: 'r',
      code: '123456',
      slotStartAt: '2026-12-10T09:00:00Z',
    };
    expect(hashVerifyPayload(base)).toBe(
      hashVerifyPayload({ ...base, slotStartAt: '2026-12-10T10:00:00+01:00' }),
    );
    expect(hashVerifyPayload(base)).not.toBe(
      hashVerifyPayload({ ...base, code: '000000' }),
    );
  });
});

describe('demo booking code', () => {
  it('is accepted only with the flag outside production', () => {
    expect(
      isDemoOtpEnabled({
        ONLINE_BOOKING_DEMO_OTP_ENABLED: 'true',
        NODE_ENV: 'development',
      }),
    ).toBe(true);
    expect(
      isDemoOtpEnabled({
        ONLINE_BOOKING_DEMO_OTP_ENABLED: 'true',
        NODE_ENV: 'production',
      }),
    ).toBe(false);
    expect(isDemoOtpEnabled({ NODE_ENV: 'development' })).toBe(false);
  });
});
