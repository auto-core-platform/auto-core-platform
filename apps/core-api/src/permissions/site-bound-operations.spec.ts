import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import { OPERATION_TABLE } from './operation-table.js';
import {
  SITE_BOUND_OPERATIONS,
  siteBoundPermissions,
} from './site-bound-operations.js';

const ADR = path.resolve(
  process.cwd(),
  '../../docs/internal/01-ADR/2026-11-02-custom-tenant-roles.md',
);

/** The operations of the ADR's table: `| Area | `Controller` | `method`, … |`. */
function operationsInAdr(): string[] {
  const rows = readFileSync(ADR, 'utf8').matchAll(
    /^\|[^|]+\| `(\w+Controller)` \| (.+) \|$/gm,
  );
  return [...rows].flatMap(([, controller, methods]) =>
    [...methods.matchAll(/`(\w+)`/g)].map(
      ([, method]) => `${controller}.${method}`,
    ),
  );
}

describe('site-bound operations (AUT-4917)', () => {
  it('are protected operations of the site scope', () => {
    const wrong = [...SITE_BOUND_OPERATIONS].filter((id) => {
      const operation = OPERATION_TABLE[id];
      return operation?.kind !== 'protected' || operation.scope !== 'site';
    });

    expect(wrong).toEqual([]);
  });

  it('match the table of the ADR', () => {
    expect(operationsInAdr().sort()).toEqual([...SITE_BOUND_OPERATIONS].sort());
  });

  it('add only permissions of listed operations', () => {
    expect(siteBoundPermissions().has('invoice.issue')).toBe(true);
    expect(siteBoundPermissions().has('finance.settings.update')).toBe(false);
    // Its operations have no site lookup, so the permission answer must not offer it.
    expect(siteBoundPermissions().has('workshop.order.create')).toBe(false);
  });
});
