import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateVoiceTranslationSettingsDto } from './voice-translation-settings.dto.js';

async function errorsFor(input: Record<string, unknown>) {
  const errors = await validate(
    plainToInstance(UpdateVoiceTranslationSettingsDto, input),
  );
  return errors.map((e) => e.property);
}

describe('UpdateVoiceTranslationSettingsDto (AUT-2745)', () => {
  it.each([
    { googleProjectId: 'my-project-123', googleLocation: 'global' },
    { googleLocation: 'europe-west3' },
  ])('accepts %j', async (input) => {
    await expect(errorsFor(input)).resolves.toEqual([]);
  });

  it.each([
    [{ googleProjectId: 'My_Project' }, 'googleProjectId'],
    [{ googleProjectId: 'abc' }, 'googleProjectId'],
    [{ googleLocation: 'evil.example/..' }, 'googleLocation'],
    [{ googleLocation: 'eu' }, 'googleLocation'],
  ])('rejects %j', async (input, field) => {
    await expect(errorsFor(input)).resolves.toEqual([field]);
  });
});
