import { Controller, Get, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { configureHttpSecurity } from '../common/http/http-security.js';
import { AuthThrottlerGuard } from './auth-throttler.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthSessionService } from './auth-session.service.js';
import { ScopeContextResponseHeadersInterceptor } from './scope-context/scope-context-response-headers.interceptor.js';
import { ScopeContextLogoutService } from './scope-context/scope-context-logout.service.js';
import { ScopeContextService } from './scope-context/scope-context.service.js';
import {
  AUTH_ME_RATE_LIMIT,
  AUTH_SWITCH_TENANT_RATE_LIMIT,
  AUTH_THROTTLER_OPTIONS,
  shouldThrottleAuthRoute,
} from './auth-throttling.js';

describe('auth throttling', () => {
  it('selects only auth routes after the API prefix', () => {
    expect(
      shouldThrottleAuthRoute({
        method: 'GET',
        originalUrl: '/api/auth/me',
      } as Request),
    ).toBe(true);
    expect(
      shouldThrottleAuthRoute({
        method: 'POST',
        originalUrl: '/api/auth/switch-tenant',
      } as Request),
    ).toBe(true);
    expect(
      shouldThrottleAuthRoute({
        method: 'POST',
        originalUrl: '/api/auth/scope-context',
      } as Request),
    ).toBe(true);
    expect(
      shouldThrottleAuthRoute({
        method: 'POST',
        originalUrl: '/api/auth/logout',
      } as Request),
    ).toBe(true);
    expect(
      shouldThrottleAuthRoute({
        method: 'GET',
        originalUrl: '/api/customers',
      } as Request),
    ).toBe(false);
    expect(
      shouldThrottleAuthRoute({
        method: 'GET',
        originalUrl: '/api/auth/me/preferences',
      } as Request),
    ).toBe(false);
  });

  it.each([
    ['GET', '/api/AUTH/ME'],
    ['GET', '/api/auth/me/'],
    ['GET', '/api/auth/me/#section'],
    ['POST', '/api/auth/switch-tenant/'],
    ['POST', '/api/auth/logout/'],
    ['POST', '/api\\Auth\\Scope-Context/'],
  ])(
    'normalizes %s %s so rate limiting cannot be bypassed (S27)',
    (method, originalUrl) => {
      expect(shouldThrottleAuthRoute({ method, originalUrl } as Request)).toBe(
        true,
      );
    },
  );

  it('defines a generous read bucket and tighter write bucket', () => {
    expect(AUTH_ME_RATE_LIMIT).toEqual({ limit: 120, ttl: 60_000 });
    expect(AUTH_SWITCH_TENANT_RATE_LIMIT).toEqual({
      limit: 10,
      ttl: 60_000,
    });
  });
});

@Controller('customers')
class CustomersController {
  @Get()
  listCustomers() {
    return { data: [] };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([AUTH_THROTTLER_OPTIONS])],
  controllers: [AuthController, CustomersController],
  providers: [
    {
      provide: AuthSessionService,
      useValue: {
        getSessionForAuthenticatedUser: jest.fn().mockResolvedValue({}),
        switchTenant: jest.fn().mockResolvedValue({}),
      },
    },
    {
      provide: ScopeContextService,
      useValue: {
        handshake: jest.fn().mockResolvedValue({
          scopeContext: 'sc',
          scopeContextDigest: 'digest',
          continuityDigest: 'lineage',
        }),
      },
    },
    {
      provide: ScopeContextLogoutService,
      useValue: { logout: jest.fn() },
    },
    ScopeContextResponseHeadersInterceptor,
    {
      provide: AuthService,
      useFactory: () =>
        new AuthService({} as never, new JwtService({}), {} as never),
    },
    {
      provide: APP_GUARD,
      useClass: AuthThrottlerGuard,
    },
  ],
})
class AuthThrottlingTestModule {}

describe('auth throttling integration', () => {
  let app: INestApplication;
  const projectId = process.env.FIREBASE_PROJECT_ID;

  // With a project ID a forged token is refused locally, without looking for cloud credentials.
  beforeAll(() => {
    process.env.FIREBASE_PROJECT_ID = 'auth-throttling-spec';
  });

  afterAll(() => {
    if (projectId === undefined) delete process.env.FIREBASE_PROJECT_ID;
    else process.env.FIREBASE_PROJECT_ID = projectId;
  });

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AuthThrottlingTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.use((req: Request, _res: Response, next: NextFunction) => {
      (req as Request & { user: unknown }).user = {
        userId: 'user-1',
        email: 'user@example.com',
        tenantId: 'tenant-1',
        role: 'ADMIN',
      };
      next();
    });
    configureHttpSecurity(app, { nodeEnv: 'test' });
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('uses separate auth buckets and skips non-auth routes', async () => {
    const server = app.getHttpServer();

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(server)
        .post('/auth/switch-tenant')
        .send({ tenantId: 'tenant-1' })
        .expect(200);
    }
    await request(server)
      .post('/auth/switch-tenant')
      .send({ tenantId: 'tenant-1' })
      .expect(429);

    for (let attempt = 0; attempt < 11; attempt += 1) {
      await request(server).get('/auth/me').expect(200);
    }

    for (let attempt = 0; attempt < 11; attempt += 1) {
      await request(server).get('/customers').expect(200);
    }

    for (let attempt = 0; attempt < 11; attempt += 1) {
      await request(server)
        .post('/auth/scope-context')
        .set('Authorization', 'Bearer test-token')
        .expect(200);
    }

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(server)
        .post('/auth/logout')
        .set('Authorization', 'Bearer test-token')
        .expect(204);
    }
    await request(server)
      .post('/auth/logout')
      .set('Authorization', 'Bearer test-token')
      .expect(429);
  });

  it('keys the IP bucket on the real client, so a forged X-Forwarded-For cannot reset the limit', async () => {
    const server = app.getHttpServer();
    // Production layout: one trusted hop appends the real client 9.9.9.9.
    const send = (forged: string) =>
      request(server)
        .post('/auth/switch-tenant')
        .set('X-Forwarded-For', `${forged}, 9.9.9.9`)
        .send({ tenantId: 'tenant-1' });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await send(`10.0.0.${attempt}`).expect(200);
    }
    await send('1.2.3.4').expect(429);
    await send('5.6.7.8').expect(429);

    // A different real client has its own bucket.
    await request(server)
      .post('/auth/switch-tenant')
      .set('X-Forwarded-For', '1.2.3.4, 8.8.8.8')
      .send({ tenantId: 'tenant-1' })
      .expect(200);
  });

  const tokenFor = (userId: string) =>
    app.get(AuthService).createTestToken({ sub: userId });

  it('lets 60 users behind one address each load 5 full pages within a minute', async () => {
    const server = app.getHttpServer();
    const tokens = Array.from({ length: 60 }, (_, i) => tokenFor(`user-${i}`));

    const statuses: number[] = [];
    for (let page = 0; page < 5; page += 1) {
      for (const token of tokens) {
        const auth = { Authorization: `Bearer ${token}` };
        statuses.push((await request(server).get('/auth/me').set(auth)).status);
        statuses.push(
          (await request(server).post('/auth/scope-context').set(auth)).status,
        );
      }
    }

    expect(statuses).toHaveLength(600);
    expect(statuses.filter((status) => status !== 200)).toEqual([]);
  }, 60_000);

  it('limits one user with a valid token, without blocking another at the same address', async () => {
    const server = app.getHttpServer();
    const busy = { Authorization: `Bearer ${tokenFor('busy-user')}` };
    for (let attempt = 0; attempt < AUTH_ME_RATE_LIMIT.limit; attempt += 1) {
      await request(server).get('/auth/me').set(busy).expect(200);
    }

    const limited = await request(server).get('/auth/me').set(busy).expect(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    await request(server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${tokenFor('other-user')}`)
      .expect(200);
  });

  it('counts calls without a valid token per address, even with different forged tokens', async () => {
    const server = app.getHttpServer();
    for (let attempt = 0; attempt < AUTH_ME_RATE_LIMIT.limit; attempt += 1) {
      await request(server)
        .get('/auth/me')
        .set('Authorization', `Bearer forged-${attempt}`)
        .expect(200);
    }

    await request(server)
      .get('/auth/me')
      .set('Authorization', 'Bearer forged-next')
      .expect(429);
    await request(server).get('/auth/me').expect(429);
    // A signed-in user at the same address is not caught by that bucket.
    await request(server)
      .get('/auth/me')
      .set('Authorization', `Bearer ${tokenFor('signed-in')}`)
      .expect(200);
  });
});
