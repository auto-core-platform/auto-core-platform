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
  it('accepts a valid project id and location', async () => {
    await expect(
      errorsFor({
        googleProjectId: 'my-project-123',
        googleLocation: 'global',
      }),
    ).resolves.toEqual([]);
    await expect(
      errorsFor({ googleLocation: 'europe-west3' }),
    ).resolves.toEqual([]);
  });

  it('rejects malformed project ids', async () => {
    await expect(errorsFor({ googleProjectId: 'My_Project' })).resolves.toEqual(
      ['googleProjectId'],
    );
    await expect(errorsFor({ googleProjectId: 'abc' })).resolves.toEqual([
      'googleProjectId',
    ]);
  });

  it('rejects locations that are not global or a region', async () => {
    await expect(
      errorsFor({ googleLocation: 'evil.example/..' }),
    ).resolves.toEqual(['googleLocation']);
  });
});
