import { describe, expect, it } from 'vitest';
import { MCP_TOOL_TABLE, OPERATION_TABLE } from './operation-table.js';
import {
  isMcpToolAllowed,
  isOperationAllowed,
  legacyAccess,
} from './permission-resolver.js';
import type { ProtectedOperation } from './operation-types.js';

/**
 * AUT-2660: payment_state and the amounts ride on the invoice read tools. MCP checks the same permission
 * as REST (`invoice.read`), not just a role, so a role without it never sees them on either path.
 */
describe('invoice payment state access (AUT-2660)', () => {
  const rest = (key: string) => OPERATION_TABLE[key] as ProtectedOperation;
  const REQUEST = { method: 'GET', path: '/api/sales/invoices' };

  it.each(['list_invoices', 'get_invoice'])(
    'MCP %s needs the same permission as the REST invoice reads',
    (tool) => {
      const entry = MCP_TOOL_TABLE[tool] as ProtectedOperation;
      expect(entry.permissions).toEqual(
        rest('SalesController.findOne').permissions,
      );
      expect(entry.permissions).toEqual(
        rest('SalesController.findAll').permissions,
      );
    },
  );

  it.each(['TECH', 'DEMO'] as const)(
    'denies %s the invoice tools over MCP and the invoice list over REST',
    (role) => {
      for (const tool of ['list_invoices', 'get_invoice']) {
        expect(isMcpToolAllowed(tool, legacyAccess(role))).toBe(false);
      }
      expect(isMcpToolAllowed('get_invoice', null)).toBe(false);
      if (role === 'TECH') {
        expect(
          isOperationAllowed(
            rest('SalesController.findAll'),
            legacyAccess(role),
            REQUEST,
          ),
        ).toBe(false);
        expect(
          isOperationAllowed(
            rest('ReceivablesController.list'),
            legacyAccess(role),
            { method: 'GET', path: '/api/finance/receivables' },
          ),
        ).toBe(false);
      }
    },
  );

  it('keeps the invoice tools for OWNER, ADMIN and SALES', () => {
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(isMcpToolAllowed('get_invoice', legacyAccess(role))).toBe(true);
    }
  });
});
