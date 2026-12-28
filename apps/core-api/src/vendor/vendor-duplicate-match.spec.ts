import { describe, expect, it } from '@jest/globals';
import { vendorNameKey } from './vendor-duplicate-match.js';

describe('vendorNameKey (AUT-3707)', () => {
  it.each([
    ['Teile Mueller', 'Teile Müller GmbH'],
    ['Teile Muller', 'Teile Müller'],
    ['Müller Teile', 'Teile Müller'],
    ['Teile Müller Ges.m.b.H.', 'Teile Müller'],
    ['Teile Müller GmbH & Co. KG', 'Teile Müller'],
    ['Teile Müller e.U.', 'TEILE MÜLLER'],
    ['Teile-Müller, AG', 'Teile Müller OG'],
  ])('treats %s and %s as similar', (a, b) => {
    expect(vendorNameKey(a)).toBe(vendorNameKey(b));
  });

  it.each([
    ['Teile Müller', 'Teile Maier'],
    ['Teile Müller', 'Müller'],
  ])('keeps %s and %s apart', (a, b) => {
    expect(vendorNameKey(a)).not.toBe(vendorNameKey(b));
  });

  it('keeps a name that consists only of a legal form', () => {
    expect(vendorNameKey('AG')).toBe('ag');
  });
});
