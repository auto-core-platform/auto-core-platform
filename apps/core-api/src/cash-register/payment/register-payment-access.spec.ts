import { describe, expect, it } from '@jest/globals';
import {
  MCP_TOOL_TABLE,
  OPERATION_TABLE,
} from '../../permissions/operation-table.js';

const ROUTES = Object.entries(OPERATION_TABLE).filter(([name]) =>
  name.startsWith('RegisterPaymentController.'),
);

describe('register payment access (AUT-4489)', () => {
  it('leaves every register payment route to people only', () => {
    expect(ROUTES).toHaveLength(10);
    for (const [, operation] of ROUTES) {
      expect(operation).toMatchObject({
        kind: 'protected',
        principals: ['USER'],
        scope: 'site',
      });
    }
  });

  it('has no MCP tool that takes or corrects a register payment', () => {
    const tools = Object.values(MCP_TOOL_TABLE).flatMap((tool) =>
      'permissions' in tool ? [...tool.permissions] : [],
    );
    expect(tools).not.toContain('cash_register.payment.take');
    expect(tools).not.toContain('cash_register.payment.correct');
  });
});
