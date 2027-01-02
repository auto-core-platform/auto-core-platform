import { describe, expect, it } from 'vitest';
import {
  readMarketingContactFlags,
  readMarketingFlagDetails,
  withMarketingContactFlags,
  withMarketingFlagRemoved,
  withMarketingFlagSet,
} from './customer-marketing-flags.js';

describe('customer marketing flags (AUT-4333)', () => {
  const at = new Date();

  it('records the import as origin with its date and keeps other custom fields', () => {
    const fields = withMarketingContactFlags(
      { colour: 'red' },
      { mailStop: true, privacyObjection: false },
      at,
    );
    expect(fields).toEqual({
      colour: 'red',
      mail_stop: true,
      mail_stop_origin: 'IMPORT',
      mail_stop_at: at.toISOString(),
    });
  });

  it('keeps the person origin when a later import repeats the flag', () => {
    const set = withMarketingFlagSet({}, 'mail_stop', {
      origin: 'PERSON',
      at,
      by: 'user-1',
    });
    const after = withMarketingContactFlags(
      set,
      { mailStop: true, privacyObjection: false },
      new Date(at.getTime() + 1000),
    );
    expect(readMarketingFlagDetails(after, 'mail_stop')).toMatchObject({
      origin: 'PERSON',
      setAt: at.toISOString(),
      setBy: 'user-1',
    });
  });

  it('reads a flag without origin as an import of unknown date', () => {
    expect(
      readMarketingFlagDetails({ mail_stop: true }, 'mail_stop'),
    ).toMatchObject({ active: true, origin: 'IMPORT', setAt: null });
  });

  it('removes one flag only and keeps who removed it and why', () => {
    const next = withMarketingFlagRemoved(
      { mail_stop: true, privacy_objection: true },
      'mail_stop',
      { at, by: 'user-1', reason: 'asked', consentId: null },
    );
    expect(readMarketingContactFlags(next)).toEqual({
      mailStop: false,
      privacyObjection: true,
    });
    expect(readMarketingFlagDetails(next, 'mail_stop')).toMatchObject({
      active: false,
      removedBy: 'user-1',
      removalReason: 'asked',
    });
  });
});
