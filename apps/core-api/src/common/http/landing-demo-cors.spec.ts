import { describe, expect, it } from 'vitest';
import { All, Controller, type INestApplication, Module } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Request, Response } from 'express';
import request from 'supertest';
import { configureHttpCors } from './landing-demo-cors.js';

type Handler = (req: Request, res: Response, next: () => void) => void;

/** The real Express adapter of Nest, on an app that only collects its handlers. */
function createMockApp() {
  const handlers: Handler[] = [];
  const use = (handler: Handler) => handlers.push(handler);
  const adapter = new ExpressAdapter({ use });
  handlers.length = 0; // without the handler that the adapter adds for itself
  return {
    use,
    enableCors: (options: Parameters<ExpressAdapter['enableCors']>[0]) =>
      adapter.enableCors(options),
    handlers,
  };
}

function createMockResponse() {
  const headers: Record<string, string | string[]> = {};
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    end() {},
  } as Response;
  return Object.assign(res, { headers });
}

describe('configureHttpCors', () => {
  it('applies credentialed dashboard CORS outside the landing demo route', async () => {
    const app = createMockApp();
    configureHttpCors(app as never, {
      dashboardOrigins: ['https://app.example.com'],
      landingPageOrigins: ['https://landing-demo.web.app'],
    });

    const req = {
      method: 'GET',
      originalUrl: '/api/customers',
      url: '/api/customers',
      headers: { origin: 'https://app.example.com' },
    } as Request;

    const res = createMockResponse();

    await new Promise<void>((resolve) => {
      app.handlers[0](req, res, resolve);
    });

    expect(res.headers['access-control-allow-origin']).toBe(
      'https://app.example.com',
    );
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    // AUT-4434: a cross-origin web app must be able to read how long to wait after a 429.
    expect(res.headers['access-control-expose-headers']).toBe(
      'Retry-After,Content-Disposition,X-Order-Signal-File',
    );
  });

  it('applies non-credentialed landing CORS only on the public demo route', async () => {
    const app = createMockApp();
    configureHttpCors(app as never, {
      dashboardOrigins: ['https://app.example.com'],
      landingPageOrigins: ['https://landing-demo.web.app'],
    });

    const req = {
      method: 'POST',
      originalUrl: '/api/public/landing-demo/access',
      url: '/api/public/landing-demo/access',
      headers: { origin: 'https://landing-demo.web.app' },
    } as Request;

    const res = createMockResponse();

    await new Promise<void>((resolve) => {
      app.handlers[0](req, res, resolve);
    });

    expect(res.headers['access-control-allow-origin']).toBe(
      'https://landing-demo.web.app',
    );
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('does not apply landing CORS to other API routes', async () => {
    const app = createMockApp();
    configureHttpCors(app as never, {
      dashboardOrigins: ['https://app.example.com'],
      landingPageOrigins: ['https://landing-demo.web.app'],
    });

    const req = {
      method: 'POST',
      originalUrl: '/api/customers',
      url: '/api/customers',
      headers: { origin: 'https://landing-demo.web.app' },
    } as Request;

    const res = createMockResponse();

    await new Promise<void>((resolve) => {
      app.handlers[0](req, res, resolve);
    });

    expect(res.headers['access-control-allow-origin']).not.toBe(
      'https://landing-demo.web.app',
    );
  });
});

@Controller()
class ProbeController {
  @All(['customers', 'public/landing-demo/access'])
  answer() {
    return { ok: true };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('CORS answers over HTTP', () => {
  const DASHBOARD = 'https://app.example.com';
  const LANDING = 'https://landing-demo.web.app';
  const FOREIGN = 'https://evil.example.net';
  const API = '/customers';
  const DEMO = '/public/landing-demo/access';
  const EXPOSED = 'Retry-After,Content-Disposition,X-Order-Signal-File';

  async function withApp(
    landingPageOrigins: string[] | undefined,
    check: (app: INestApplication) => Promise<void>,
  ) {
    const moduleRef = await Test.createTestingModule({
      imports: [ProbeModule],
    }).compile();
    const app = moduleRef.createNestApplication({ logger: false });
    configureHttpCors(app, {
      dashboardOrigins: [DASHBOARD, 'https://admin.example.com'],
      landingPageOrigins,
    });
    await app.init();
    try {
      await check(app);
    } finally {
      await app.close();
    }
  }

  async function send(
    app: INestApplication,
    method: 'get' | 'post' | 'options',
    path: string,
    origin?: string,
  ) {
    const call = request(app.getHttpServer())[method](path);
    if (origin) void call.set('Origin', origin);
    if (method === 'options') {
      void call
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type');
    }
    const response = await call;
    return {
      status: response.status,
      ok: (response.body as { ok?: boolean }).ok === true,
      headers: Object.fromEntries(
        Object.entries(response.headers as Record<string, string>).filter(
          ([name]) => name.startsWith('access-control-') || name === 'vary',
        ),
      ),
    };
  }

  const dashboardHeaders = {
    'access-control-allow-credentials': 'true',
    'access-control-expose-headers': EXPOSED,
  };
  const dashboardPreflight = {
    ...dashboardHeaders,
    'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE',
    'access-control-allow-headers': 'authorization,content-type',
    vary: 'Origin, Access-Control-Request-Headers',
  };
  const landingPreflight = {
    'access-control-allow-methods': 'POST,OPTIONS',
    'access-control-allow-headers': 'authorization,content-type',
    vary: 'Origin, Access-Control-Request-Headers',
  };
  const allow = (origin: string) => ({ 'access-control-allow-origin': origin });

  it.each([
    // Dashboard rules: credentials, and only the listed origins are named.
    [
      'get',
      API,
      DASHBOARD,
      { ...allow(DASHBOARD), ...dashboardHeaders, vary: 'Origin' },
    ],
    ['get', API, LANDING, { ...dashboardHeaders, vary: 'Origin' }],
    ['get', API, FOREIGN, { ...dashboardHeaders, vary: 'Origin' }],
    ['get', API, 'null', { ...dashboardHeaders, vary: 'Origin' }],
    ['get', API, undefined, { ...dashboardHeaders, vary: 'Origin' }],
    ['options', API, DASHBOARD, { ...allow(DASHBOARD), ...dashboardPreflight }],
    ['options', API, LANDING, dashboardPreflight],
    ['options', API, FOREIGN, dashboardPreflight],
    // Landing rules on the public demo route: never credentials.
    ['post', DEMO, LANDING, { ...allow(LANDING), vary: 'Origin' }],
    ['post', DEMO, DASHBOARD, { vary: 'Origin' }],
    ['post', DEMO, FOREIGN, { vary: 'Origin' }],
    ['options', DEMO, LANDING, { ...allow(LANDING), ...landingPreflight }],
    ['options', DEMO, DASHBOARD, landingPreflight],
    ['options', DEMO, FOREIGN, landingPreflight],
  ] as const)('%s %s from %s', async (method, path, origin, headers) => {
    await withApp([LANDING], async (app) => {
      const answer = await send(app, method, path, origin);
      expect(answer.headers).toEqual(headers);
      if (method === 'options') {
        expect(answer.status).toBe(204);
      } else {
        // CORS informs the browser only; the route itself answers.
        expect(answer.ok).toBe(true);
      }
    });
  });

  it('uses the dashboard rules on the demo route without landing origins', async () => {
    await withApp(undefined, async (app) => {
      expect((await send(app, 'post', DEMO, DASHBOARD)).headers).toEqual({
        ...allow(DASHBOARD),
        ...dashboardHeaders,
        vary: 'Origin',
      });
      expect((await send(app, 'post', DEMO, LANDING)).headers).toEqual({
        ...dashboardHeaders,
        vary: 'Origin',
      });
    });
  });
});
