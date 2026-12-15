import { ForbiddenException } from '@nestjs/common';
import { assertLegacySessionAccess } from './legacy-session-access.js';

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
  it('TECH on a non-mechanic route gets MECHANIC_ROUTE_FORBIDDEN without internal wording', () => {
    const body = bodyOf(() =>
      assertLegacySessionAccess(
        'TECH',
        { method: 'GET', path: '/api/customers', url: '', originalUrl: '' },
        () => false,
      ),
    );
    expect(body.code).toBe('MECHANIC_ROUTE_FORBIDDEN');
    expect(JSON.stringify(body)).not.toMatch(/MechanicAccessible|@/);
  });

  it('TECH on an allowed route still passes', () => {
    expect(() =>
      assertLegacySessionAccess(
        'TECH',
        { method: 'GET', path: '/api/mechanic/tasks', url: '', originalUrl: '' },
        () => true,
      ),
    ).not.toThrow();
  });

  it('DEMO forbidden action gets DEMO_ACTION_FORBIDDEN', () => {
    const body = bodyOf(() =>
      assertLegacySessionAccess(
        'DEMO',
        { method: 'DELETE', path: '/api/customers/1', url: '', originalUrl: '' },
        () => false,
      ),
    );
    expect(body.code).toBe('DEMO_ACTION_FORBIDDEN');
  });
});
