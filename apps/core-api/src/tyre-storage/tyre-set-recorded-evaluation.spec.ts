import { evaluateRecordedTyreSet } from './tyre-set-recorded-evaluation.js';

const ASOF = new Date('2026-06-01T00:00:00Z');
const SCOPE = { tenantId: 't1', siteId: 's1' };

function prismaFor(country: string, overrides: unknown = {}) {
  return {
    legalEntity: {
      findFirst: jest.fn().mockResolvedValue({ country_iso: country }),
    },
    tyreStorageSettings: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ recommendation_overrides: overrides }),
    },
  } as never;
}

function row(
  season: 'SUMMER' | 'WINTER' | 'ALL_SEASON',
  depth: unknown,
  dots: string[] = [],
  positions: unknown = null,
) {
  return {
    season,
    dot_codes: dots,
    positions_json: positions,
    tread_depth_mm_json: depth,
    site_id: 's1',
  } as never;
}

describe('evaluateRecordedTyreSet (AUT-2091)', () => {
  it.each([
    ['AT', 'SUMMER', 3.2, 'GOOD'],
    ['AT', 'SUMMER', 2.8, 'RECOMMENDED'],
    ['AT', 'WINTER', 3.2, 'URGENT'],
    ['AT', 'WINTER', 4.5, 'RECOMMENDED'],
    ['DE', 'WINTER', 3.2, 'RECOMMENDED'],
    ['DE', 'WINTER', 1.2, 'URGENT'],
    ['DE', 'SUMMER', 3.5, 'GOOD'],
  ] as const)('%s %s at %s mm is %s', async (country, season, mm, status) => {
    const result = await evaluateRecordedTyreSet(
      prismaFor(country),
      SCOPE,
      row(season, { FL: mm }),
      ASOF,
    );
    expect(result?.FL?.status).toBe(status);
  });

  it('applies tenant threshold overrides', async () => {
    const result = await evaluateRecordedTyreSet(
      prismaFor('AT', { AT_SUMMER_LIGHT: { recommendedBelowMm: 4 } }),
      SCOPE,
      row('SUMMER', { FL: 3.5 }),
      ASOF,
    );
    expect(result?.FL?.status).toBe('RECOMMENDED');
  });

  it('adds DOT age and ignores an unparsable DOT', async () => {
    const ok = await evaluateRecordedTyreSet(
      prismaFor('AT'),
      SCOPE,
      row('SUMMER', { FL: 5 }, ['2423']),
      ASOF,
    );
    expect(ok?.FL?.dot?.ageMonths).toBeGreaterThan(24);
    const bad = await evaluateRecordedTyreSet(
      prismaFor('AT'),
      SCOPE,
      row('SUMMER', { FL: 5 }, ['xx']),
      ASOF,
    );
    expect(bad?.FL?.dot).toBeNull();
  });

  it('evaluates each wheel with its own DOT from positions_json', async () => {
    const result = await evaluateRecordedTyreSet(
      prismaFor('AT'),
      SCOPE,
      row('SUMMER', { FL: 5, RL: 5 }, ['2423', '1012'], {
        FL: { dot_code: '2423' },
        RL: { dot_code: '1012' },
      }),
      ASOF,
    );
    expect(result?.FL?.reasonCodes).not.toContain(
      'DOT_REPLACEMENT_RECOMMENDED',
    );
    expect(result?.RL?.reasonCodes).toContain('DOT_REPLACEMENT_RECOMMENDED');
    expect(result?.RL?.status).toBe('RECOMMENDED');
  });

  it('treats duplicate and blank scanner slots as one DOT', async () => {
    const result = await evaluateRecordedTyreSet(
      prismaFor('AT'),
      SCOPE,
      row('SUMMER', { FL: 5, RR: 5 }, ['1012', '', '1012', '1012']),
      ASOF,
    );
    expect(result?.FL?.reasonCodes).toContain('DOT_REPLACEMENT_RECOMMENDED');
    expect(result?.RR?.reasonCodes).toContain('DOT_REPLACEMENT_RECOMMENDED');
  });

  it('maps a 4-slot positional scanner list to FL/FR/RL/RR', async () => {
    const result = await evaluateRecordedTyreSet(
      prismaFor('AT'),
      SCOPE,
      row('SUMMER', { FL: 5, RL: 5 }, ['2423', '2423', '1012', '2423']),
      ASOF,
    );
    expect(result?.FL?.reasonCodes).not.toContain(
      'DOT_REPLACEMENT_RECOMMENDED',
    );
    expect(result?.RL?.reasonCodes).toContain('DOT_REPLACEMENT_RECOMMENDED');
  });

  it('leaves the DOT off when several DOTs exist without a position mapping', async () => {
    const result = await evaluateRecordedTyreSet(
      prismaFor('AT'),
      SCOPE,
      row('SUMMER', { FL: 5 }, ['2423', '1012', '2423']),
      ASOF,
    );
    expect(result?.FL?.dot).toBeNull();
  });

  it('returns null without usable depths', async () => {
    expect(
      await evaluateRecordedTyreSet(
        prismaFor('AT'),
        SCOPE,
        row('SUMMER', null),
        ASOF,
      ),
    ).toBeNull();
    expect(
      await evaluateRecordedTyreSet(
        prismaFor('AT'),
        SCOPE,
        row('SUMMER', { FL: 'x' }),
        ASOF,
      ),
    ).toBeNull();
  });
});
