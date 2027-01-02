import { describe, expect, it } from 'vitest';
import { OPERATION_TABLE } from './operation-table.js';
import { legacyAccess } from './permission-resolver.js';

function entryOf(handler: string) {
  const entry = OPERATION_TABLE[`WorkshopKpiReportsController.${handler}`];
  if (entry?.kind !== 'protected') throw new Error(`${handler} not protected`);
  return entry;
}

describe('workshop KPI operation table (AUT-1988)', () => {
  it('gives OWNER, ADMIN and SALES the totals permission', () => {
    const entry = entryOf('getWorkshopKpis');
    expect(entry.permissions).toEqual(['report.workshop_kpi.read']);
    expect([...entry.legacy].sort()).toEqual(['ADMIN', 'OWNER', 'SALES']);
  });

  it('keeps per-employee figures to OWNER and ADMIN', () => {
    const entry = entryOf('getWorkshopKpisByMechanic');
    expect(entry.permissions).toEqual(['report.workshop_kpi.mechanic.read']);
    expect([...entry.legacy].sort()).toEqual(['ADMIN', 'OWNER']);
  });

  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', false],
    ['TECH', false],
    ['ACCOUNTING', false],
  ] as const)('%s holds the per-employee permission: %s', (role, held) => {
    expect(
      legacyAccess(role).permissions.has('report.workshop_kpi.mechanic.read'),
    ).toBe(held);
  });
});
