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
    expect([...former]).toEqual([['landstraße 12', 'Neue Straße 5']]);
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
    expect(former.get('4020 wels')).toBe('4020 Linz');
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
    expect(former.size).toBe(0);
    expect(
      replaceFormerSellerValues(
        'Zweigstelle Landstraße 12 seit 1990',
        formerSellerValues(seller, [{ address_street: 'Landstraße 12' }]),
      ),
    ).toBe('Zweigstelle Landstraße 12 seit 1990');
  });
});
