import { describe, expect, it, vi } from 'vitest';
import { unsavedSettings } from './workshop-unsaved-settings.js';

const client = (countryIso: string | null) => ({
  legalEntity: {
    findFirst: vi
      .fn()
      .mockResolvedValue(countryIso ? { country_iso: countryIso } : null),
  },
});

describe('unsavedSettings (AUT-4345)', () => {
  it.each([
    ['DE', 'Europe/Berlin'],
    ['AT', 'Europe/Vienna'],
    [null, 'Europe/Vienna'],
  ])('company country %s gives %s', async (country, timezone) => {
    const settings = await unsavedSettings(client(country), 'tenant-1');

    expect(settings.id).toBe('');
    expect(settings.timezone).toBe(timezone);
    expect(settings.openingHours).toHaveLength(7);
  });
});
