import {
  FAKE_BUNDLE,
  FAKE_DE_TEXTS,
  FakeWithdrawalTextSource,
  fakeSeller,
} from './distance-contract.spec.support.js';
import { renderWithdrawalTexts } from './withdrawal-text.render.js';
import type { WithdrawalTexts } from './withdrawal-text.source.js';

const source = new FakeWithdrawalTextSource();

function withDe(overrides: Partial<WithdrawalTexts>) {
  return new FakeWithdrawalTextSource({
    version: 'fake-v1',
    de: { ...FAKE_DE_TEXTS, ...overrides },
  });
}

describe('renderWithdrawalTexts (AUT-4239)', () => {
  it('fills the trader slots in every language and section', () => {
    const rendered = renderWithdrawalTexts(source, fakeSeller());

    expect(rendered?.version).toBe('fake-v1');
    expect(rendered?.de.instruction).toEqual([
      'FAKE instruction paragraph Werkstattgasse 1, 8010 Graz werkstatt@example.at',
    ]);
    expect(rendered?.de.earlyStartConsent).toBe(
      'FAKE early start request to Werkstatt Muster GmbH',
    );
    expect(rendered?.en?.information).toEqual([
      'FAKE english information paragraph Werkstatt Muster GmbH',
    ]);
    expect(rendered?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps the second address line and answers no English without an English bundle', () => {
    const rendered = renderWithdrawalTexts(
      withDe({}),
      fakeSeller({ address_line2: 'Hof 2' }),
    );

    expect(rendered?.de.instruction[0]).toContain(
      'Werkstattgasse 1, Hof 2, 8010 Graz',
    );
    expect(rendered?.en).toBeNull();
  });

  it.each([
    'name',
    'address_street',
    'address_zip',
    'address_city',
    'email',
  ] as const)('renders nothing when the seller has no %s', (field) => {
    expect(
      renderWithdrawalTexts(source, fakeSeller({ [field]: '  ' })),
    ).toBeNull();
    expect(
      renderWithdrawalTexts(source, fakeSeller({ [field]: null as never })),
    ).toBeNull();
  });

  it.each([
    ['an empty information section', { information: [] }],
    ['an empty instruction section', { instruction: [] }],
    ['an empty model form', { modelForm: [] }],
    ['a blank paragraph', { instruction: ['   '] }],
    ['a blank consent', { earlyStartConsent: '' }],
    ['an unknown slot', { modelForm: ['FAKE {{unknownSlot}}'] }],
  ])('renders nothing with %s', (_name, overrides) => {
    expect(renderWithdrawalTexts(withDe(overrides), fakeSeller())).toBeNull();
  });

  it('renders nothing when a used phone slot has no number', () => {
    const phone = withDe({ information: ['FAKE call {{traderPhone}}'] });

    expect(
      renderWithdrawalTexts(phone, fakeSeller({ phone: null })),
    ).toBeNull();
    expect(renderWithdrawalTexts(phone, fakeSeller())?.de.information).toEqual([
      'FAKE call +43 316 000000',
    ]);
  });

  it('renders nothing when only the English version is incomplete', () => {
    const broken = new FakeWithdrawalTextSource({
      ...FAKE_BUNDLE,
      en: { ...FAKE_DE_TEXTS, instruction: [] },
    });

    expect(renderWithdrawalTexts(broken, fakeSeller())).toBeNull();
  });

  it('renders nothing without a bundle for the country', () => {
    expect(
      renderWithdrawalTexts({ find: () => null }, fakeSeller()),
    ).toBeNull();
  });

  it('asks the source for the country of the seller', () => {
    const find = jest.fn().mockReturnValue(FAKE_BUNDLE);

    renderWithdrawalTexts({ find }, fakeSeller({ country_iso: 'DE' }));

    expect(find).toHaveBeenCalledWith('DE');
  });

  it('changes the checksum with the wording, the version and the seller, and keeps it otherwise', () => {
    const sha = (from = source, seller = fakeSeller()): string | undefined =>
      renderWithdrawalTexts(from, seller)?.sha256;

    expect(sha()).toBe(sha());
    expect(
      sha(new FakeWithdrawalTextSource({ ...FAKE_BUNDLE, version: 'fake-v2' })),
    ).not.toBe(sha());
    expect(
      sha(
        new FakeWithdrawalTextSource({
          ...FAKE_BUNDLE,
          de: { ...FAKE_DE_TEXTS, modelForm: ['FAKE changed paragraph'] },
        }),
      ),
    ).not.toBe(sha());
    expect(sha(source, fakeSeller({ email: 'other@example.at' }))).not.toBe(
      sha(),
    );
  });
});
