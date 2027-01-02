import { describe, expect, it } from 'vitest';
import { isMcpToolAllowed, legacyAccess } from './permission-resolver.js';

/** AUT-1714: the MCP margin report is cost data like the REST margin report. */
describe('MCP vehicle stock reports and vehicle_stock.cost.read', () => {
  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', false],
    ['TECH', false],
    ['DEMO', false],
    ['ACCOUNTING', false],
  ] as const)('get_vehicle_stock_margin_report for %s: %s', (role, allowed) => {
    expect(
      isMcpToolAllowed('get_vehicle_stock_margin_report', legacyAccess(role)),
    ).toBe(allowed);
  });

  it('keeps the age report for SALES (cost fields are projected out)', () => {
    expect(
      isMcpToolAllowed('get_vehicle_stock_age_report', legacyAccess('SALES')),
    ).toBe(true);
  });
});
