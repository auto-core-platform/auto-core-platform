import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { resolveGewaehrleistungDueSiteIds } from './gewaehrleistung-due-sites.js';

describe('resolveGewaehrleistungDueSiteIds', () => {
  const authorized = ['wien', 'graz'];

  it('WHEN no site is requested THEN the active site is used', () => {
    expect(resolveGewaehrleistungDueSiteIds(undefined, 'wien', [])).toEqual([
      'wien',
    ]);
  });

  it('WHEN ALL is requested THEN every authorized site is used', () => {
    expect(resolveGewaehrleistungDueSiteIds('ALL', 'wien', authorized)).toEqual(
      ['graz', 'wien'],
    );
  });

  it('WHEN an authorized site is requested THEN only it is used', () => {
    expect(
      resolveGewaehrleistungDueSiteIds('graz', 'wien', authorized),
    ).toEqual(['graz']);
  });

  it('WHEN a site outside the authorized sites is requested THEN 403', () => {
    expect(() =>
      resolveGewaehrleistungDueSiteIds('other', 'wien', authorized),
    ).toThrow(ForbiddenException);
  });
});
