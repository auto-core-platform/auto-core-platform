import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHECK_IN_ACKNOWLEDGEMENT_TEXT_DE,
  CHECK_IN_ACKNOWLEDGEMENT_TEXT_EN,
  CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_EN,
  signedCheckInLanguage,
} from './workshop-check-in-acknowledgement.js';

function localeLabel(lng: 'de' | 'en'): string {
  const file = join(process.cwd(), '../../locales', lng, 'workshop.json');
  const json = JSON.parse(readFileSync(file, 'utf8')) as {
    checkIn: { review: { signatureAcknowledgementLabel: string } };
  };
  return json.checkIn.review.signatureAcknowledgementLabel;
}

describe('check-in acknowledgement text parity (AUT-2437)', () => {
  it('stored DE text equals the label the signer sees', () => {
    expect(localeLabel('de')).toBe(CHECK_IN_ACKNOWLEDGEMENT_TEXT_DE);
  });

  it('stored EN text equals the label the signer sees', () => {
    expect(localeLabel('en')).toBe(CHECK_IN_ACKNOWLEDGEMENT_TEXT_EN);
  });
});

describe('signed check-in language (AUT-3927)', () => {
  it.each([
    ['de', CHECK_IN_ACKNOWLEDGEMENT_TEXT_DE],
    ['en', CHECK_IN_ACKNOWLEDGEMENT_TEXT_EN],
  ])('reads %s from the signed statement', (locale, text) => {
    expect(
      signedCheckInLanguage({ signature: { acknowledgement_text: text } }),
    ).toBe(locale);
  });

  it('reads it from the note of an absent customer', () => {
    expect(
      signedCheckInLanguage({
        signature: null,
        customer_absent: {
          acknowledgement_text: CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_EN,
        },
      }),
    ).toBe('en');
  });

  it('answers nothing for an unknown or missing statement', () => {
    expect(
      signedCheckInLanguage({ signature: { acknowledgement_text: 'x' } }),
    ).toBeUndefined();
    expect(signedCheckInLanguage({ signature: null })).toBeUndefined();
  });
});
