import {
  ExecutionContext,
  ForbiddenException,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import { MECHANIC_ACCESSIBLE_KEY } from '../common/decorators/mechanic-accessible.decorator.js';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator.js';
import { ALLOW_PLATFORM_ADMIN_KEY } from '../common/decorators/allow-platform-admin.decorator.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

const TECH_USER = {
  userId: 'firebase-uid-tech',
  email: 'mechanic@workshop.at',
  tenantId: 'tenant-1',
  role: 'TECH',
};

const ADMIN_USER = {
  userId: 'firebase-uid-admin',
  email: 'admin@workshop.at',
  tenantId: 'tenant-1',
  role: 'ADMIN',
};

function buildGuard(
  user: object,
  handlerMetadata: Record<string, boolean> = {},
  request: { method?: string; url?: string } = {},
): {
  guard: JwtAuthGuard;
  context: ExecutionContext;
  authenticateBearerToken: jest.Mock<
    (header: string, options: object) => Promise<object>
  >;
} {
  const reflector = new Reflector();
  jest
    .spyOn(reflector, 'getAllAndOverride')
    .mockImplementation((key: unknown) => {
      if (key === IS_PUBLIC_KEY) return false;
      if (key === ALLOW_PLATFORM_ADMIN_KEY) return false;
      if (key === MECHANIC_ACCESSIBLE_KEY)
        return handlerMetadata[MECHANIC_ACCESSIBLE_KEY] ?? false;
      return undefined;
    });

  const authenticateBearerToken = jest
    .fn<(header: string, options: object) => Promise<object>>()
    .mockResolvedValue(user);
  const authService = { authenticateBearerToken };

  const tenantContext = {
    setAuthenticatedUser: jest.fn<() => void>(),
  };

  const guard = new JwtAuthGuard(
    reflector,
    authService as never,
    tenantContext as never,
  );

  const mockRequest = {
    method: request.method ?? 'GET',
    url: request.url ?? '/api/customers',
    headers: { authorization: 'Bearer test-token' },
    user: undefined as unknown,
  };

  const context = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => mockRequest }),
  } as unknown as ExecutionContext;

  return { guard, context, authenticateBearerToken };
}

describe('JwtAuthGuard — mechanic-mode restrictions (ADR-0014 §8.2)', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('allows TECH user to access an endpoint marked @MechanicAccessible()', async () => {
    const { guard, context } = buildGuard(TECH_USER, {
      [MECHANIC_ACCESSIBLE_KEY]: true,
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('lets the registered PermissionGuard authorize a technician on a migrated route', async () => {
    @UseGuards(PermissionGuard)
    class PermissionProtectedController {}

    const { guard, context } = buildGuard(TECH_USER);
    Object.assign(context, { getClass: () => PermissionProtectedController });

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('rejects TECH user attempting to access a back-office endpoint', async () => {
    const { guard, context } = buildGuard(TECH_USER, {
      [MECHANIC_ACCESSIBLE_KEY]: false,
    });
    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects TECH user with code FORBIDDEN_PERMISSION and no internal wording', async () => {
    const { guard, context } = buildGuard(TECH_USER, {
      [MECHANIC_ACCESSIBLE_KEY]: false,
    });
    const error = await guard.canActivate(context).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    const body = (error as ForbiddenException).getResponse() as {
      code: string;
      message: string;
    };
    expect(body.code).toBe('FORBIDDEN_PERMISSION');
    expect(JSON.stringify(body)).not.toMatch(/MechanicAccessible|@/);
  });

  it('allows non-TECH (ADMIN) user to access a back-office endpoint', async () => {
    const { guard, context } = buildGuard(ADMIN_USER, {
      [MECHANIC_ACCESSIBLE_KEY]: false,
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('allows non-TECH (SALES) user to access a back-office endpoint', async () => {
    const { guard, context } = buildGuard(
      { ...ADMIN_USER, role: 'SALES' },
      { [MECHANIC_ACCESSIBLE_KEY]: false },
    );
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});

describe('JwtAuthGuard — member without any role (AUT-869)', () => {
  function run(controller: string, handler: string) {
    const { guard, context } = buildGuard({ ...ADMIN_USER, role: '' });
    const target = { [controller]: class {} }[controller];
    Object.assign(context, {
      getClass: () => target,
      getHandler: () => ({ name: handler }),
    });
    return guard.canActivate(context);
  }

  it('refuses a session route that is not open without a role', async () => {
    await expect(run('SavedViewsController', 'list')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('lets the member read the own session', async () => {
    await expect(run('AuthController', 'getMe')).resolves.toBe(true);
  });
});

describe('JwtAuthGuard — tenant pinning (AUT-3220)', () => {
  function run(method: string, url = '/api/customers') {
    return buildGuard(ADMIN_USER, {}, { method, url });
  }

  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])(
    'authenticates %s without switching to another tenant',
    async (method) => {
      const { guard, context, authenticateBearerToken } = run(method);
      await guard.canActivate(context);
      expect(authenticateBearerToken).toHaveBeenCalledWith(
        'Bearer test-token',
        {
          pinActiveTenant: true,
        },
      );
    },
  );

  it('keeps the recovering fallback for GET', async () => {
    const { guard, context, authenticateBearerToken } = run('GET');
    await guard.canActivate(context);
    expect(authenticateBearerToken).toHaveBeenCalledWith('Bearer test-token', {
      pinActiveTenant: false,
    });
  });

  it.each([
    '/api/auth/logout',
    '/api/auth/switch-tenant',
    '/api/auth/scope-context',
  ])(
    'does not pin POST %s, so a locked tenant cannot block recovery',
    async (url) => {
      const { guard, context, authenticateBearerToken } = run('POST', url);
      await guard.canActivate(context);
      expect(authenticateBearerToken).toHaveBeenCalledWith(
        'Bearer test-token',
        {
          pinActiveTenant: false,
        },
      );
    },
  );
});
