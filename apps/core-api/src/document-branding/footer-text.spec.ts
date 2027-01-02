import { describe, expect, it } from 'vitest';
import {
  formerSellerValues,
  replaceFormerSellerValues,
  resolveFooterPlaceholders,
  type FooterSeller,
} from './footer-text.js';

const seller: FooterSeller = {
  name: 'Example Linz GmbH',
  address_street: 'Neue Straße 5',
  address_line2: null,
  address_zip: '4020',
  address_city: 'Linz',
  vat_id: 'ATU12345678',
};
const OLD_FOOTER =
  'Example Linz GmbH · Landstraße 12 · 4020 Linz · UID ATU12345678';

describe('resolveFooterPlaceholders', () => {
  it('fills company, address and UID', () => {
    expect(
      resolveFooterPlaceholders('{firma} · {anschrift} · UID {uid}', seller),
    ).toBe('Example Linz GmbH · Neue Straße 5, 4020 Linz · UID ATU12345678');
  });

  it('drops a segment whose values are all missing', () => {
    expect(
      resolveFooterPlaceholders('{firma} · UID {uid}', {
        ...seller,
        vat_id: null,
      }),
    ).toBe('Example Linz GmbH');
  });

  it('leaves free text alone and strips characters a theme rejects', () => {
    expect(resolveFooterPlaceholders('Seit 1990 {other}', seller)).toBe(
      'Seit 1990 {other}',
    );
    expect(
      resolveFooterPlaceholders('{firma}', { ...seller, name: 'A <B>' }),
    ).toBe('A  B');
  });
});

describe('formerSellerValues', () => {
  it('maps an old street to the current one', () => {
    const former = formerSellerValues(seller, [
      { address_street: 'Landstraße 12' },
    ]);
    expect([...former.former]).toEqual([['landstraße 12', 'Neue Straße 5']]);
    expect(replaceFormerSellerValues(OLD_FOOTER, former)).toBe(
      'Example Linz GmbH · Neue Straße 5 · 4020 Linz · UID ATU12345678',
    );
  });

  it('rebuilds "ZIP city" from changes of single columns', () => {
    const former = formerSellerValues(seller, [
      { address_city: 'Wels' },
      { address_zip: '4600' },
    ]);
    expect(replaceFormerSellerValues('A · 4600 Wels · B', former)).toBe(
      'A · 4020 Linz · B',
    );
    expect(former.former.get('4020 wels')).toBe('4020 Linz');
  });

  it('keeps the UID label and drops a segment without a successor', () => {
    const former = formerSellerValues({ ...seller, vat_id: null }, [
      { vat_id: 'ATU99999999' },
    ]);
    expect(replaceFormerSellerValues('A · UID ATU99999999 · B', former)).toBe(
      'A · B',
    );
    expect(
      replaceFormerSellerValues(
        'UID: ATU99999999',
        formerSellerValues(seller, [{ vat_id: 'ATU99999999' }]),
      ),
    ).toBe('UID: ATU12345678');
  });

  it('ignores values that are current again, partial text and empty rows', () => {
    const former = formerSellerValues(seller, [
      { address_street: 'Neue Straße 5' },
      null,
      { address_street: null },
    ]);
    expect(former.former.size).toBe(0);
    expect(
      replaceFormerSellerValues(
        'Zweigstelle Landstraße 12 seit 1990',
        formerSellerValues(seller, [{ address_street: 'Landstraße 12' }]),
      ),
    ).toBe('Zweigstelle Landstraße 12 seit 1990');
  });
});

describe('values that contain a separator', () => {
  const at = (changes: Partial<FooterSeller>): FooterSeller => ({
    ...seller,
    ...changes,
  });

  it.each([
    {
      title: 'old value is a prefix of the new one, separated by a comma',
      current: at({ address_street: 'Landstraße 12, Top 4' }),
      before: { address_street: 'Landstraße 12' },
      footer: 'A · Landstraße 12 · 4020 Linz',
      expected: 'A · Landstraße 12, Top 4 · 4020 Linz',
    },
    {
      title: 'old value contains a comma',
      current: at({ address_street: 'Neue Straße 5' }),
      before: { address_street: 'Landstraße 12, Top 4' },
      footer: 'A · Landstraße 12, Top 4 · 4020 Linz',
      expected: 'A · Neue Straße 5 · 4020 Linz',
    },
    {
      title: 'name contains a dash',
      current: at({ name: 'Huber – Autohaus Linz GmbH' }),
      before: { name: 'Huber – Autohaus GmbH' },
      footer: 'Huber – Autohaus GmbH · 4020 Linz',
      expected: 'Huber – Autohaus Linz GmbH · 4020 Linz',
    },
    {
      title: 'new value is a prefix of the old one',
      current: at({ address_street: 'Landstraße 12' }),
      before: { address_street: 'Landstraße 12, Top 4' },
      footer: 'Landstraße 12, Top 4 · 4020 Linz',
      expected: 'Landstraße 12 · 4020 Linz',
    },
    {
      title: 'an old address supplement in its own segment',
      current: at({ address_line2: null }),
      before: { address_line2: 'Hof 2' },
      footer: 'Neue Straße 5 · Hof 2 · 4020 Linz',
      expected: 'Neue Straße 5 · 4020 Linz',
    },
    {
      title: 'a current address typed by hand after a half-typed save',
      current: at({ address_street: 'Neue Straße 5, Top 3' }),
      before: { address_street: 'Neue Straße 5' },
      footer: 'A · Neue Straße 5, Top 3 · 4020 Linz',
      expected: 'A · Neue Straße 5, Top 3 · 4020 Linz',
    },
    {
      title: 'old value is now split into street and supplement',
      current: at({
        address_street: 'Landstraße 12',
        address_line2: 'Top 4',
      }),
      before: { address_street: 'Landstraße 12, Top 4', address_line2: null },
      footer: 'A · Landstraße 12, Top 4 · 4020 Linz',
      expected: 'A · Landstraße 12, Top 4 · 4020 Linz',
    },
  ])('$title', ({ current, before, footer, expected }) => {
    const history = formerSellerValues(current, [before]);

    const once = replaceFormerSellerValues(footer, history);

    expect(once).toBe(expected);
    // Applying it again changes nothing, so the status is no longer outdated.
    expect(replaceFormerSellerValues(once, history)).toBe(expected);
  });
});
