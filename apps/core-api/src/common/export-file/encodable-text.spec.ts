import { describe, expect, it } from 'vitest';
import { isEncodableText } from './encodable-text.js';

describe('isEncodableText', () => {
  it.each(['win1252', 'latin1', 'ISO-8859-15'])(
    'accepts umlauts and refuses U+FFFD and emoji in %s',
    (encoding) => {
      expect(isEncodableText('Ölfilter Größe', encoding)).toBe(true);
      expect(isEncodableText('\uFFFDlfilter', encoding)).toBe(false);
      expect(isEncodableText('Ölfilter 😀', encoding)).toBe(false);
    },
  );

  it.each([
    ['win1252', true],
    ['latin1', false],
    ['ISO-8859-15', true],
  ])('knows whether %s has the euro sign', (encoding, expected) => {
    expect(isEncodableText('5 €', encoding)).toBe(expected);
  });
});
