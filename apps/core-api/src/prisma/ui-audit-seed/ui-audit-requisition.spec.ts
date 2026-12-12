import { toteCodes } from './ui-audit-picking.js';
import { UI_AUDIT_REQUISITION_ORDER } from './ui-audit-requisition.js';

describe('ui-audit-requisition', () => {
  it('orders a positive quantity at a positive cost for a seeded workshop order', () => {
    expect(UI_AUDIT_REQUISITION_ORDER.orderKey).toMatch(/^UIA-WO-\d+$/);
    expect(UI_AUDIT_REQUISITION_ORDER.quantity).toBeGreaterThan(0);
    expect(UI_AUDIT_REQUISITION_ORDER.unitCost).toBeGreaterThan(0);
  });

  it('falls back to a tote the picking step creates', () => {
    expect(toteCodes('main')).toContain(
      UI_AUDIT_REQUISITION_ORDER.fallbackToteCode,
    );
  });
});
