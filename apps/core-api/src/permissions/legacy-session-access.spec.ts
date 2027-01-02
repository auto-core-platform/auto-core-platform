import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { assertLegacySessionAccess } from './legacy-session-access.js';
import { OPERATION_TABLE } from './operation-table.js';

function bodyOf(fn: () => void): { code: string; message: string } {
  try {
    fn();
  } catch (error) {
    return (error as ForbiddenException).getResponse() as {
      code: string;
      message: string;
    };
  }
  throw new Error('expected ForbiddenException');
}

describe('assertLegacySessionAccess', () => {
  it('TECH on a non-mechanic route gets FORBIDDEN_PERMISSION without internal wording', () => {
    const body = bodyOf(() =>
      assertLegacySessionAccess(
        'TECH',
        { method: 'GET', path: '/api/customers', url: '', originalUrl: '' },
        () => false,
        () => undefined,
      ),
    );
    expect(body.code).toBe('FORBIDDEN_PERMISSION');
    expect(JSON.stringify(body)).not.toMatch(/MechanicAccessible|@/);
  });

  it('TECH on an allowed route still passes', () => {
    expect(() =>
      assertLegacySessionAccess(
        'TECH',
        {
          method: 'GET',
          path: '/api/mechanic/tasks',
          url: '',
          originalUrl: '',
        },
        () => true,
        () => undefined,
      ),
    ).not.toThrow();
  });

  it('DEMO forbidden action gets DEMO_ACTION_FORBIDDEN', () => {
    const body = bodyOf(() =>
      assertLegacySessionAccess(
        'DEMO',
        {
          method: 'DELETE',
          path: '/api/customers/1',
          url: '',
          originalUrl: '',
        },
        () => false,
        () => undefined,
      ),
    );
    expect(body.code).toBe('DEMO_ACTION_FORBIDDEN');
  });

  it('leaves a member without any role only the own-session routes open to it (AUT-869)', () => {
    const visit = (operation: string) => () =>
      assertLegacySessionAccess(
        '',
        { method: 'GET', path: '/api/x', url: '', originalUrl: '' },
        () => true,
        () => OPERATION_TABLE[operation],
      );

    expect(visit('AuthController.getMe')).not.toThrow();
    expect(visit('MePermissionsController.getPermissions')).not.toThrow();
    // These session routes run without PermissionGuard, so only this check refuses them.
    expect(visit('SavedViewsController.list')).toThrow(ForbiddenException);
    expect(visit('DashboardWidgetsController.list')).toThrow(
      ForbiddenException,
    );
  });
});
