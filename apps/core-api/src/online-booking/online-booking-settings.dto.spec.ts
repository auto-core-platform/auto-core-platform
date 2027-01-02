import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateOnlineBookingSettingsDto } from './dto/online-booking.dto.js';

async function check(privacyNoticeUrl: unknown) {
  const dto = plainToInstance(UpdateOnlineBookingSettingsDto, {
    privacyNoticeUrl,
  });
  return { dto, errors: await validate(dto) };
}

describe('UpdateOnlineBookingSettingsDto privacyNoticeUrl (AUT-3794)', () => {
  it('accepts and trims a web address', async () => {
    const { dto, errors } = await check(' https://example.at/datenschutz ');
    expect(errors).toHaveLength(0);
    expect(dto.privacyNoticeUrl).toBe('https://example.at/datenschutz');
  });

  it.each(['', '  ', null])('removes the link for %o', async (value) => {
    const { dto, errors } = await check(value);
    expect(errors).toHaveLength(0);
    expect(dto.privacyNoticeUrl).toBeNull();
  });

  it.each([
    'javascript:alert(1)',
    'example.at/datenschutz',
    'ftp://example.at/x',
    'https://user:pw@example.at/',
    `https://example.at/${'a'.repeat(500)}`,
    12,
  ])('rejects %o', async (value) => {
    const { errors } = await check(value);
    expect(errors).not.toHaveLength(0);
  });
});
