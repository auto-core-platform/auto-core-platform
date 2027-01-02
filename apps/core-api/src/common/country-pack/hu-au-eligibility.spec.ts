import { describe, expect, it, vi } from 'vitest';
import { isHuAuSite, loadHuAuEligibility } from './hu-au-eligibility.js';

function db(
  entities: { id: string; country_iso: string }[],
  sites: { id: string }[] = [],
) {
  return {
    legalEntity: {
      findMany: vi.fn<() => Promise<unknown>>().mockResolvedValue(entities),
    },
    site: {
      findMany: vi.fn<() => Promise<unknown>>().mockResolvedValue(sites),
    },
  };
}

const german = { id: 'le-de', country_iso: 'DE' };
const austrian = { id: 'le-at', country_iso: 'AT' };

describe('loadHuAuEligibility', () => {
  it('allows no vehicle without a German legal entity', async () => {
    const result = await loadHuAuEligibility(db([austrian]) as never, 't-1');

    expect(result.available).toBe(false);
    expect(result.allows(null)).toBe(false);
    expect(result.allows('site-1')).toBe(false);
  });

  it('blocks the sites of other countries in a mixed tenant', async () => {
    const result = await loadHuAuEligibility(
      db([german, austrian], [{ id: 'site-at' }]) as never,
      't-1',
    );

    expect(result.blockedSiteIds).toEqual(['site-at']);
    expect(result.allows('site-at')).toBe(false);
    expect(result.allows('site-de')).toBe(true);
    expect(result.allows(null)).toBe(true);
  });
});

describe('isHuAuSite', () => {
  it.each([
    ['a German site', [german], 'site-de', true],
    ['an Austrian site', [austrian], 'site-at', false],
    ['a German tenant without an active site', [german], null, true],
    ['a mixed tenant without an active site', [german, austrian], null, false],
    ['a tenant without a legal entity', [], null, false],
  ])('answers for %s', async (_name, entities, siteId, expected) => {
    await expect(
      isHuAuSite(db(entities) as never, 't-1', siteId),
    ).resolves.toBe(expected);
  });
});
