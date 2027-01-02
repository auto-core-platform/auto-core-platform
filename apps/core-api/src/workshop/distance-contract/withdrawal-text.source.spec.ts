import { renderWithdrawalTexts } from './withdrawal-text.render.js';
import { fakeSeller } from './distance-contract.spec.support.js';
import {
  CodeWithdrawalTextSource,
  DISTANCE_CONTRACT_COUNTRIES_FLAG as FLAG,
} from './withdrawal-text.source.js';

describe('CodeWithdrawalTextSource (AUT-4239)', () => {
  const source = new CodeWithdrawalTextSource();
  const previous = process.env[FLAG];
  const render = (country: 'AT' | 'DE', phone = '+43 316 000000') =>
    renderWithdrawalTexts(source, fakeSeller({ country_iso: country, phone }));

  beforeEach(() => {
    delete process.env[FLAG];
  });

  afterAll(() => {
    if (previous === undefined) delete process.env[FLAG];
    else process.env[FLAG] = previous;
  });

  it.each(['AT', 'DE'] as const)(
    'WHEN nothing is switched on THEN there are no texts for %s',
    (country) => {
      expect(source.find(country)).toBeNull();
      expect(render(country)).toBeNull();
    },
  );

  it.each([
    ['AT', 'DE'],
    ['DE', 'AT'],
  ] as const)('WHEN %s is switched on THEN %s stays off', (on, off) => {
    process.env[FLAG] = ` ${on.toLowerCase()} `;

    expect(source.find(on)).not.toBeNull();
    expect(source.find(off)).toBeNull();
  });

  // A changed hash means changed legal wording: ship it under a new version, after comparing with the annex.
  it.each([
    [
      'AT',
      'at-fagg-2026-10-01',
      '4c257799b20e49692c71fa68eb3bef0e72b36cc69741b42392921981b7c5655d',
    ],
    [
      'DE',
      'de-egbgb-2026-321',
      'b37aa73ef223a2ea7055a68f07339db1f36712cca367870065a7cb9fce9aafe7',
    ],
  ] as const)(
    'keeps the wording for %s of version %s unchanged',
    (country, version, sha256) => {
      process.env[FLAG] = 'AT,DE';

      expect(render(country)).toMatchObject({ version, sha256 });
    },
  );

  it.each(['AT', 'DE'] as const)(
    'renders no texts for a %s seller without a phone number',
    (country) => {
      process.env[FLAG] = 'AT,DE';

      expect(render(country, '')).toBeNull();
    },
  );
});
