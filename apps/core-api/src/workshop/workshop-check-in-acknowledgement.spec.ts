import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHECK_IN_ACKNOWLEDGEMENT_TEXT_DE,
  CHECK_IN_ACKNOWLEDGEMENT_TEXT_EN,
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
