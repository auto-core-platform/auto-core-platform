import { describe, expect, it } from 'vitest';
import { parseShadowBackfillArgv } from './backfill-shadow-roles.js';

describe('parseShadowBackfillArgv', () => {
  const parse = (...flags: string[]) =>
    parseShadowBackfillArgv(['node', 'script', ...flags]);

  it('takes one tenant, or all tenants without an argument', () => {
    expect(parse('--tenant=t1')).toEqual({ tenantId: 't1' });
    expect(parse()).toEqual({});
  });

  it.each([
    ['an empty tenant', ['--tenant=']],
    ['a blank tenant', ['--tenant= ']],
    ['two tenants', ['--tenant=t1', '--tenant=t2']],
    ['an unknown argument', ['--apply']],
  ])('rejects %s instead of running for all tenants', (_, flags) => {
    expect(() => parse(...flags)).toThrow();
  });
});
