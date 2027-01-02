import { describe, expect, it } from 'vitest';
import { forbiddenPermission } from './forbidden-permission.js';

describe('forbiddenPermission', () => {
  it('carries FORBIDDEN_PERMISSION and no decorator, role or permission names', () => {
    const error = forbiddenPermission();
    expect(error.getStatus()).toBe(403);
    const body = error.getResponse() as { code: string; message: string };
    expect(body.code).toBe('FORBIDDEN_PERMISSION');
    expect(JSON.stringify(body)).not.toMatch(
      /@|MechanicAccessible|OWNER|ADMIN|ADVISOR|SALES|MCP/,
    );
  });
});
