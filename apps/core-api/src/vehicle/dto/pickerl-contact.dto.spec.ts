import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RecordPickerlContactDto } from './pickerl-contact.dto.js';

async function check(input: Record<string, unknown>) {
  const dto = plainToInstance(RecordPickerlContactDto, input);
  return { dto, errors: await validate(dto) };
}

describe('RecordPickerlContactDto note and follow-up (AUT-1813)', () => {
  it('trims the note and treats whitespace as no note', async () => {
    const trimmed = await check({ note: '  Kunde ruft zurück  ' });
    expect(trimmed.errors).toHaveLength(0);
    expect(trimmed.dto.note).toBe('Kunde ruft zurück');

    const blank = await check({ note: '   ' });
    expect(blank.errors).toHaveLength(0);
    expect(blank.dto.note).toBeUndefined();
  });

  it('accepts exactly 500 characters and rejects 501', async () => {
    expect((await check({ note: 'a'.repeat(500) })).errors).toHaveLength(0);
    expect((await check({ note: 'a'.repeat(501) })).errors).toHaveLength(1);
  });

  it('accepts YYYY-MM-DD and rejects other date formats', async () => {
    expect((await check({ follow_up_on: '2026-12-15' })).errors).toHaveLength(0);
    expect((await check({ follow_up_on: '15.12.2026' })).errors).toHaveLength(1);
    expect(
      (await check({ follow_up_on: '2026-12-15T10:00:00Z' })).errors,
    ).toHaveLength(1);
  });
});
